import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile, realpath } from "node:fs/promises";
import { StringDecoder } from "node:string_decoder";
import { openSync, readSync, closeSync, fstatSync, existsSync } from "node:fs";
import path from "node:path";
import type { Check } from "./types";

export interface CheckRunner {
  run(
    folder: string,
    command: string,
    signal: AbortSignal,
    output: (text: string) => void,
  ): Promise<Pick<Check, "code" | "status">>;
}
// The elevated Windows backend keeps its machine provisioning record in
// CODEX_HOME. Only the sandbox broker may reuse it. Project commands always
// get a new scratch profile, with no access to that record or app credentials.
let windowsQueue = Promise.resolve();
export function sandboxConfig(rules: Record<string, string>, windows: boolean) {
  return [
    'default_permissions = "checks"',
    ...(windows ? ["[windows]", 'sandbox = "elevated"'] : []),
    "[permissions.checks.filesystem]",
    ...Object.entries(rules).map(
      ([k, v]) => JSON.stringify(k) + " = " + JSON.stringify(v),
    ),
    "[permissions.checks.network]",
    "enabled = false",
  ].join("\n");
}
const windows = process.platform === "win32";
const shell = windows
  ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe")
  : "/bin/sh";
export class IsolatedChecks implements CheckRunner {
  constructor(
    private binary: string,
    private temp: string,
  ) {}
  async run(
    cwd: string,
    command: string,
    signal: AbortSignal,
    output: (text: string) => void,
  ) {
    const execute = () => this.execute(cwd, command, signal, output);
    if (!windows) return execute();
    // Serialize profile updates while the broker owns the shared ACLs.
    const job = windowsQueue.then(execute);
    windowsQueue = job.then(
      () => {},
      () => {},
    );
    return job;
  }
  private async execute(
    cwd: string,
    command: string,
    signal: AbortSignal,
    output: (text: string) => void,
  ) {
    signal.throwIfAborted();
    await mkdir(this.temp, { recursive: true, mode: 0o700 });
    const home = await mkdtemp(path.join(this.temp, "check-"));
    const scratch = path.join(home, "scratch");
    const broker = windows ? path.join(this.temp, "windows-sandbox") : home;
    try {
      await mkdir(scratch);
      if (windows) await mkdir(broker, { recursive: true });
      const roots = new Set(
        [
          path.dirname(this.binary),
          ...(windows
            ? [process.env.SystemRoot, process.env.ProgramFiles]
            : [
                "/usr",
                "/bin",
                "/lib",
                "/lib64",
                "/etc",
                "/opt/homebrew",
                "/System",
                "/Library/Developer",
              ]),
        ].filter((x): x is string => !!x && existsSync(x)),
      );
      const entries = (process.env.PATH ?? "")
        .split(path.delimiter)
        .filter((x) => path.isAbsolute(x));
      for (const entry of entries) {
        if (windows && existsSync(path.join(entry, "node.exe"))) {
          roots.add(await realpath(entry));
          continue;
        }
        if (
          !/(?:[/\\](?:node|nodejs|go|rust|python|jdk|java|ruby|deno|bun)[/\\][^/\\]+[/\\]bin|[/\\]nodejs)$/i.test(
            entry,
          )
        )
          continue;
        const resolved = await realpath(entry).catch(() => "");
        if (resolved)
          roots.add(
            path.basename(resolved) === "bin"
              ? path.dirname(resolved)
              : resolved,
          );
      }
      const rules: Record<string, string> = { ":minimal": "read" };
      for (const dir of roots) rules[dir] = "read";
      rules[cwd] = "write";
      rules[path.join(cwd, ".git")] = "read";
      rules[scratch] = "write";
      const config = sandboxConfig(rules, windows);
      await writeFile(path.join(broker, "config.toml"), config, {
        mode: 0o600,
      });
      const env: NodeJS.ProcessEnv = {
        CODEX_HOME: broker,
        HOME: scratch,
        USERPROFILE: scratch,
        TMPDIR: scratch,
        TEMP: scratch,
        TMP: scratch,
        PATH: [
          ...new Set([
            ...entries,
            ...[...roots]
              .filter((x) => existsSync(path.join(x, "bin", "node")))
              .map((x) => path.join(x, "bin")),
          ]),
        ].join(path.delimiter),
        LANG: "C.UTF-8",
        CI: "true",
        NO_COLOR: "1",
        npm_config_offline: "true",
      };
      for (const key of [
        "SystemRoot",
        "WINDIR",
        "COMSPEC",
        "PATHEXT",
        "ProgramFiles",
        "ProgramData",
        "SystemDrive",
        "USERNAME",
        "USERDOMAIN",
      ])
        if (process.env[key]) env[key] = process.env[key];
      const run = (line: string, emit: (s: string) => void) =>
        new Promise<number>((resolve, reject) => {
          signal.throwIfAborted();
          // Node can drop buffered console writes through a sandbox socket. Use a
          // parent-owned file descriptor and tail it while the process is alive.
          const fd = openSync(path.join(home, "output.log"), "w+", 0o600);
          let offset = 0;
          const decoder = new StringDecoder("utf8");
          const buffer = Buffer.alloc(65536);
          const drain = () => {
            const end = fstatSync(fd).size;
            if (end - offset > buffer.length) {
              offset = end - buffer.length;
              emit("\n[earlier output omitted]\n");
            }
            if (end > offset) {
              const n = readSync(fd, buffer, 0, end - offset, offset);
              offset += n;
              emit(decoder.write(buffer.subarray(0, n)));
            }
          };
          const proc = spawn(
            this.binary,
            [
              "sandbox",
              "-P",
              "checks",
              "--",
              shell,
              ...(windows ? ["/d", "/s", "/c"] : ["-c"]),
              line,
            ],
            {
              cwd,
              env,
              windowsHide: true,
              detached: !windows,
              stdio: ["ignore", fd, fd],
            },
          );
          let expired = false;
          const stop = () => {
            if (!proc.pid) return;
            if (windows)
              spawn("taskkill", ["/pid", String(proc.pid), "/T", "/F"], {
                windowsHide: true,
                stdio: "ignore",
              }).on("error", () => proc.kill());
            else
              try {
                process.kill(-proc.pid, "SIGKILL");
              } catch {
                proc.kill("SIGKILL");
              }
          };
          const timer = setTimeout(() => {
            expired = true;
            stop();
          }, 300000);
          signal.addEventListener("abort", stop, { once: true });
          const interval = setInterval(() => {
            drain();
            if (offset > 32 * 1024 * 1024) stop();
          }, 120);
          proc.on("error", reject);
          proc.once("close", (code) => {
            clearInterval(interval);
            drain();
            closeSync(fd);
            const tail = decoder.end();
            if (tail) emit(tail);
            clearTimeout(timer);
            signal.removeEventListener("abort", stop);
            if (offset > 32 * 1024 * 1024)
              reject(Error("Output exceeded 32 MB."));
            else if (expired) reject(Error("Check exceeded five minutes."));
            else if (signal.aborted) reject(signal.reason);
            else resolve(code ?? -1);
          });
        });
      let probe = "";
      const code = await run(
        windows
          ? 'if exist "%CODEX_HOME%\\config.toml" (exit /b 1) else (echo isolated)'
          : 'test ! -r "$CODEX_HOME/config.toml" && test ! -w .git && test -w . && echo isolated',
        (s) => (probe = (probe + s).slice(-1000)),
      );
      if (code !== 0 || !probe.includes("isolated"))
        throw Error(
          "Local isolation unavailable. Check was not run. " +
            (windows
              ? "Allow Windows sandbox setup when prompted and retry. If setup is blocked, ask an administrator to enable the elevated backend. "
              : "") +
            probe.trim().slice(-800),
        );
      if (!command) return { status: "passed" as const, code: 0 };
      const result = await run(command, output);
      return {
        status: result === 0 ? ("passed" as const) : ("failed" as const),
        code: result,
      };
    } finally {
      await rm(home, { recursive: true, force: true, maxRetries: 3 }).catch(
        () => {},
      );
    }
  }
}
