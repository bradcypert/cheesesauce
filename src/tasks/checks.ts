import { pathToFileURL } from "node:url";
import { stableRust } from "../projects/runtime";
import { randomUUID } from "node:crypto";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import {
  copyFile,
  cp,
  mkdtemp,
  mkdir,
  rm,
  writeFile,
  realpath,
} from "node:fs/promises";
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
    server?: LanguageLaunch,
    manager?: import("../projects/model").Manager,
  ): Promise<Pick<Check, "code" | "status">>;
}
function sandboxConfig(rules: Record<string, string>) {
  return [
    'default_permissions = "checks"',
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
export type LanguageLaunch = {
  executable: string;
  prepare: (
    scratch: string,
    env: NodeJS.ProcessEnv,
  ) => Promise<{ exe: string; args: string[] }>;
  connect: (child: ChildProcessWithoutNullStreams) => Promise<void>;
};
export class IsolatedChecks implements CheckRunner {
  constructor(
    private binary: string,
    private temp: string,
    private windowsHelper = path.resolve("release/native/windows-check.exe"),
  ) {}
  async run(
    cwd: string,
    command: string,
    signal: AbortSignal,
    output: (text: string) => void,
    server?: LanguageLaunch,
    manager?: import("../projects/model").Manager,
  ) {
    signal.throwIfAborted();
    await mkdir(this.temp, { recursive: true, mode: 0o700 });
    const home = await realpath(await mkdtemp(path.join(this.temp, "check-")));
    const scratch = path.join(home, "scratch");
    try {
      await mkdir(scratch);

      const entries = (process.env.PATH ?? "")
        .split(path.delimiter)
        .filter((x) => path.isAbsolute(x));
      let rust = "";
      if (manager === "cargo") {
        rust = await stableRust();
        if (rust) entries.unshift(path.join(rust, "bin"));
      }
      const rules: Record<string, string> = { ":minimal": "read" };
      if (windows) {
        // Per-user and CI installations usually lack AppContainer read access.
        // Copy only the Node distribution into disposable storage. Do not
        // change permissions on installed software or copy user npm settings.
        const node = entries.find((x) => existsSync(path.join(x, "node.exe")));
        if ((command || server) && node) {
          const bin = path.join(scratch, "runtime");
          await mkdir(bin);
          await copyFile(
            path.join(node, "node.exe"),
            path.join(bin, "node.exe"),
          );
          const npm = path.join(node, "node_modules", "npm");
          if (
            /\bnpm\b/i.test(command) &&
            existsSync(npm) &&
            existsSync(path.join(node, "npm.cmd"))
          ) {
            await copyFile(
              path.join(node, "npm.cmd"),
              path.join(bin, "npm.cmd"),
            );
            await cp(npm, path.join(bin, "node_modules", "npm"), {
              recursive: true,
            });
          }
          entries.unshift(bin);
        }
      } else {
        const roots = new Set(
          [
            path.dirname(this.binary),
            "/usr",
            "/bin",
            "/lib",
            "/lib64",
            "/etc",
            "/opt/homebrew",
            "/System",
            "/Library/Developer",
          ].filter((x): x is string => !!x && existsSync(x)),
        );
        for (const entry of entries) {
          if (
            !/(?:[/\\](?:node|nodejs|go|rust|python|jdk|java|ruby|deno|bun)[/\\][^/\\]+[/\\](?:(?:x64|arm64)[/\\])?bin|[/\\]nodejs)$/i.test(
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
        if (server) {
          // Only the selected installation is readable, including rustup's adjacent libraries.
          if (
            /[/\\]\.rustup[/\\]toolchains[/\\][^/\\]+[/\\]bin[/\\]rust-analyzer$/.test(
              server.executable,
            )
          )
            roots.add(path.dirname(path.dirname(server.executable)));
          else if (!server.executable.startsWith("/usr/"))
            roots.add(server.executable);
          for (const entry of entries) {
            if (
              /[/\\]go[/\\][^/\\]+[/\\](?:x64|arm64)[/\\]bin$/i.test(entry) &&
              existsSync(path.join(entry, "go"))
            )
              roots.add(path.dirname(await realpath(entry)));
          }
        }
        if (rust) roots.add(rust);
        if (
          manager === "uv" ||
          manager === "pnpm" ||
          manager === "go" ||
          manager === "pip"
        ) {
          const tool = manager === "pip" ? "python3" : manager;
          const bin = entries.find((x) => existsSync(path.join(x, tool)));
          if (bin) {
            const launcher = path.join(bin, tool);
            const exe = await realpath(launcher);
            roots.add(exe);
            if (manager === "pnpm" && exe.endsWith("/pnpm/bin/pnpm.cjs"))
              roots.add(path.dirname(path.dirname(exe)));
          }
        }
        for (const dir of roots) rules[dir] = "read";
        rules[cwd] = "write";
        rules[path.join(cwd, ".git")] = "read";
        rules[scratch] = "write";
        entries.push(
          ...[...roots]
            .filter((x) => existsSync(path.join(x, "bin", "node")))
            .map((x) => path.join(x, "bin")),
        );
      }
      const config = windows ? "isolation probe" : sandboxConfig(rules);
      await writeFile(path.join(home, "config.toml"), config, {
        mode: 0o600,
      });
      if (windows && manager && manager !== "npm") {
        entries.unshift(
          path.join(cwd, ".cs-tools", "bin"),
          path.join(cwd, ".cs-tools"),
        );
      }
      if (manager === "pip" || manager === "uv")
        entries.unshift(path.join(cwd, ".venv", windows ? "Scripts" : "bin"));
      const env: NodeJS.ProcessEnv = {
        ...(manager === "go"
          ? {
              GOTOOLCHAIN: "local",
              GOTMPDIR: scratch,
              GOCACHE: path.join(scratch, "go-cache"),
              GOPROXY:
                command === "go mod vendor"
                  ? pathToFileURL(path.join(cwd, ".go-proxy")).href
                  : "off",
              GOSUMDB: "off",
              GOWORK: "off",
              GOFLAGS:
                command === "go mod vendor" ? "-modcacherw" : "-mod=vendor",
              GOENV: "off",
              CGO_ENABLED: "0",
            }
          : {}),
        ...(windows && manager === "cargo" ? { LIB: process.env.LIB } : {}),
        ...(manager === "cargo"
          ? {
              CARGO_NET_OFFLINE: "true",
              CARGO_HOME: path.join(cwd, ".cargo-home"),
            }
          : {}),
        ...(manager === "pnpm"
          ? {
              npm_config_manage_package_manager_versions: "false",
              npm_config_ignore_pnpmfile: "true",
              COREPACK_ENABLE_NETWORK: "0",
            }
          : {}),
        ...(manager === "pip" || manager === "uv"
          ? {
              PYTHONNOUSERSITE: "1",
              PIP_NO_INDEX: "1",
              UV_OFFLINE: "1",
              UV_PYTHON_DOWNLOADS: "never",
            }
          : {}),
        CODEX_HOME: home,
        HOME: scratch,
        USERPROFILE: scratch,
        ...(windows
          ? {
              APPDATA: scratch,
              LOCALAPPDATA: scratch,
              // Node's default module resolver stats every ancestor, including
              // the inaccessible drive root, even when the entry point is local.
              NODE_OPTIONS: "--preserve-symlinks --preserve-symlinks-main",
            }
          : {}),
        TMPDIR: scratch,
        TEMP: scratch,
        TMP: scratch,
        PATH: [...new Set(entries)].join(path.delimiter),
        LANG: "C.UTF-8",
        CI: "true",
        NO_COLOR: "1",
        npm_config_offline: "true",
        // npm and pnpm prepend ancestor node_modules/.bin directories to
        // PATH. macOS can refuse that search before it reaches the real sh.
        ...(!windows ? { npm_config_script_shell: shell } : {}),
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
      async function prepareProfile() {
        const profile = "Cheesesauce." + randomUUID();
        if (windows) {
          // Windows redirects Temp and LocalAppData inside the AppContainer.
          // The empty profile lives only under this run's disposable scratch root.
          const data = path.join(scratch, "Packages", profile);
          await Promise.all(
            ["AC/Temp", "LocalState", "LocalCache", "RoamingState"].map((dir) =>
              mkdir(path.join(data, dir), { recursive: true }),
            ),
          );
        }
        return profile;
      }
      const run = async (line: string, emit: (s: string) => void) => {
        const profile = await prepareProfile();
        return new Promise<number>((resolve, reject) => {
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
            windows ? this.windowsHelper : this.binary,
            windows
              ? [
                  profile,
                  cwd,
                  path.join(cwd, ".git"),
                  scratch,
                  shell,
                  'cmd.exe /d /s /c "' + line + '"',
                ]
              : ["sandbox", "-P", "checks", "--", shell, "-c", line],
            {
              cwd: windows ? home : cwd,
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
            else if (windows && code === 125)
              reject(
                Error(
                  "AppContainer could not complete the check. Inspect the isolation log.",
                ),
              );
            else if (expired) reject(Error("Check exceeded five minutes."));
            else if (signal.aborted) reject(signal.reason);
            else resolve(code ?? -1);
          });
        });
      };
      let probe = "";
      const code = await run(
        windows
          ? 'if exist "%CODEX_HOME%\\config.toml" (exit /b 1) else (echo isolated)'
          : 'test ! -r "$CODEX_HOME/config.toml" && test ! -w .git && test -w . && echo isolated',
        (s) => (probe = (probe + s).slice(-1000)),
      ).catch((e) => {
        signal.throwIfAborted();
        throw Error(String(e) + " " + probe.trim().slice(-800));
      });
      if (code !== 0 || !probe.includes("isolated"))
        throw Error(
          "Local isolation unavailable. Check was not run. " +
            (windows
              ? "Check Windows AppContainer support and folder permissions, then retry. "
              : "") +
            probe.trim().slice(-800),
        );
      if (server) {
        const profile = await prepareProfile();
        const { exe, args } = await server.prepare(scratch, env);
        if (
          !path.isAbsolute(exe) ||
          [exe, ...args].some(
            (v) => /[\r\n\0]/.test(v) || (windows && v.includes('"')),
          )
        )
          throw Error("Invalid language server.");
        signal.throwIfAborted();
        const proc = spawn(
          windows ? this.windowsHelper : this.binary,
          windows
            ? [
                profile,
                cwd,
                path.join(cwd, ".git"),
                scratch,
                exe,
                [exe, ...args].map((a) => '"' + a + '"').join(" "),
              ]
            : ["sandbox", "-P", "checks", "--", exe, ...args],
          {
            cwd: windows ? home : cwd,
            env,
            windowsHide: true,
            detached: !windows,
            stdio: "pipe",
          },
        );
        const done = new Promise<void>((resolve) => {
          proc.once("close", () => resolve());
          proc.on("error", () => resolve());
        });
        const stop = () => {
          if (proc.pid && proc.exitCode === null) {
            if (windows) proc.kill();
            else
              try {
                process.kill(-proc.pid, "SIGKILL");
              } catch {
                proc.kill();
              }
          }
        };
        signal.addEventListener("abort", stop, { once: true });
        try {
          await server.connect(proc);
        } finally {
          signal.removeEventListener("abort", stop);
          stop();
          await done;
        }
        return { status: "passed" as const, code: 0 };
      }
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
