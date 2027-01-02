import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { IsolatedChecks } from "../tasks/checks";
import { permitted } from "../tasks/git";
import { configure, family, language, prepare, type Server } from "./language";
import type { Position, Hit, Inspection } from "./types";

type Loc = {
  uri?: string;
  targetUri?: string;
  range?: Range;
  targetSelectionRange?: Range;
};
type Range = { start: { line: number; character: number } };
type Packet = {
  id?: number | string;
  method?: string;
  params?: { items?: unknown[] };
  result?: unknown;
  error?: { code?: number };
};
class ContentModified extends Error {}
class Client {
  private buffer = Buffer.alloc(0);
  private next = 0;
  private requests = new Map<
    number,
    { ok: (v: unknown) => void; fail: (e: Error) => void }
  >();
  private ended = false;
  private finish!: () => void;
  done = new Promise<void>((resolve) => (this.finish = resolve));

  constructor(
    private proc: ChildProcessWithoutNullStreams,
    private folder: { name: string; uri: string },
    private diagnostic?: (message: string) => void,
  ) {
    proc.stderr.resume();
    proc.stdout.on("data", (chunk: Buffer) => {
      try {
        this.receive(chunk);
      } catch {
        this.end();
      }
    });
    proc.stdin.on("error", () => this.end());
    proc.once("error", () => this.end());
    proc.once("close", () => this.end());
  }
  end() {
    this.ended = true;
    for (const pending of this.requests.values())
      pending.fail(
        Error("Language server stopped. Check the installation and toolchain."),
      );
    this.requests.clear();
    this.finish();
  }
  private receive(chunk: Buffer) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    if (this.buffer.length > 12_000_000) throw Error();
    for (;;) {
      const pos = this.buffer.indexOf("\r\n\r\n");
      if (pos < 0) return;
      const len = Number(
        this.buffer
          .toString("ascii", 0, pos)
          .match(/Content-Length:\s*(\d+)/i)?.[1],
      );
      if (!Number.isSafeInteger(len) || len < 1 || len > 12_000_000)
        throw Error();
      const end = pos + 4 + len;
      if (this.buffer.length < end) return;
      const packet: Packet = JSON.parse(
        this.buffer.toString("utf8", pos + 4, end),
      );
      this.buffer = this.buffer.subarray(end);
      if (packet.method) {
        if (
          this.diagnostic &&
          ["window/logMessage", "window/showMessage"].includes(packet.method)
        )
          this.diagnostic(JSON.stringify(packet.params).slice(0, 500));
        if (packet.id === undefined) continue;
        const result =
          packet.method === "workspace/configuration"
            ? packet.params?.items?.map(() => null)
            : packet.method === "workspace/workspaceFolders"
              ? [this.folder]
              : packet.method === "workspace/applyEdit"
                ? { applied: false }
                : null;
        this.send({ id: packet.id, result });
      } else if (typeof packet.id === "number") {
        const pending = this.requests.get(packet.id);
        if (packet.error) {
          this.diagnostic?.(JSON.stringify(packet.error).slice(0, 1200));
          const message = "Language server could not resolve this symbol.";
          pending?.fail(
            packet.error.code === -32801
              ? new ContentModified(message)
              : Error(message),
          );
        } else pending?.ok(packet.result);
      }
    }
  }
  send(data: object) {
    if (this.ended) throw Error("Language server unavailable.");
    const body = JSON.stringify({ jsonrpc: "2.0", ...data });
    this.proc.stdin.write(
      "Content-Length: " + Buffer.byteLength(body) + "\r\n\r\n" + body,
    );
  }
  async request<T>(method: string, params: object, signal: AbortSignal) {
    // The review files are immutable, but a server can invalidate a lookup
    // while indexing them. Keep the original deadline across all attempts.
    const delays = [100, 300, 900];
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.requestOnce<T>(method, params, signal);
      } catch (error) {
        if (
          !(error instanceof ContentModified) ||
          method === "initialize" ||
          attempt >= delays.length
        )
          throw error;
        await wait(delays[attempt], undefined, { signal });
      }
    }
  }
  private requestOnce<T>(method: string, params: object, signal: AbortSignal) {
    const id = ++this.next;
    const stop = () => {
      this.requests.get(id)?.fail(Error("Lookup cancelled or timed out."));
      if (!this.ended) this.send({ method: "$/cancelRequest", params: { id } });
    };
    return new Promise<T>((resolve, reject) => {
      signal.throwIfAborted();
      this.requests.set(id, { ok: (v) => resolve(v as T), fail: reject });
      signal.addEventListener("abort", stop, { once: true });
      this.send({ id, method, params });
    }).finally(() => {
      signal.removeEventListener("abort", stop);
      this.requests.delete(id);
    });
  }
}
const uri = (p: string) => pathToFileURL(p).href;
type Capabilities = {
  implementationProvider?: unknown;
  callHierarchyProvider?: unknown;
  positionEncoding?: string;
};
export class Index {
  private stop = new AbortController();
  private opened = new Set<string>();
  private ready?: Promise<{ rpc: Client; root: string; cap: Capabilities }>;
  private idle?: NodeJS.Timeout;
  constructor(
    private runner: Pick<IsolatedChecks, "run">,
    private temp: string,
    private lang: string,
    private server: Server,
    private files: Map<string, string>,
    private diagnostic?: (message: string) => void,
  ) {}
  close() {
    clearTimeout(this.idle);
    this.stop.abort();
  }
  get stopped() {
    return this.stop.signal.aborted;
  }
  private async start() {
    await mkdir(this.temp, { recursive: true });
    const root = await realpath(
      await mkdtemp(path.join(this.temp, "reading-")),
    );
    const folder = { uri: uri(root), name: "review" };
    let tsserver: { path: string } | undefined;
    const signal = AbortSignal.any([
      this.stop.signal,
      AbortSignal.timeout(process.platform === "win32" ? 120000 : 45000),
    ]);
    try {
      for (const [name, text] of this.files) {
        if (name === "go.mod" && this.lang === "go") continue;
        if (family(name) !== this.lang || !permitted(name))
          throw Error("Excluded file in language index.");
        const file = path.join(root, name);
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, text, { flag: "wx", mode: 0o600 });
      }
      await configure(root, this.lang, this.files);
      signal.throwIfAborted();
    } catch (e) {
      await rm(root, { recursive: true, force: true });
      throw e;
    }
    return new Promise<{ rpc: Client; root: string; cap: Capabilities }>(
      (resolve, reject) => {
        void this.runner
          .run(root, "", this.stop.signal, () => {}, {
            executable: this.server.exe,
            prepare: (scratch, env) => {
              // Resolve only the staged TypeScript distribution. Workspace discovery
              // would otherwise walk out of the approved tree on Windows.
              if (this.lang === "typescript" && process.platform !== "win32")
                tsserver = {
                  path: path.join(
                    scratch,
                    "node_modules",
                    "typescript",
                    "lib",
                    "tsserver.js",
                  ),
                };
              return prepare(this.lang, this.server, scratch, env);
            },
            connect: async (proc) => {
              if (this.diagnostic) {
                let detail = "";
                proc.stderr.on("data", (chunk) => {
                  detail = (detail + chunk.toString()).slice(-2400);
                });
                proc.once("close", (code, signal) => {
                  if (!this.stopped)
                    this.diagnostic?.(
                      "Server exit " + code + " " + signal + " " + detail,
                    );
                });
              }
              const rpc = new Client(proc, folder, this.diagnostic);
              const init = await rpc.request<{ capabilities: Capabilities }>(
                "initialize",
                {
                  processId: null,
                  rootUri: folder.uri,
                  workspaceFolders: [folder],
                  capabilities: {
                    general: { positionEncodings: ["utf-16"] },
                    textDocument: {
                      definition: { linkSupport: true },
                      hover: { contentFormat: ["plaintext"] },
                    },
                    workspace: { workspaceFolders: true },
                  },
                  initializationOptions: tsserver
                    ? { tsserver, disableAutomaticTypingAcquisition: true }
                    : this.lang === "rust"
                      ? {
                          checkOnSave: false,
                          procMacro: { enable: false },
                          cargo: {
                            buildScripts: { enable: false },
                            offline: true,
                          },
                          diagnostics: { enable: false },
                        }
                      : undefined,
                },
                signal,
              );
              if (
                init.capabilities.positionEncoding &&
                init.capabilities.positionEncoding !== "utf-16"
              )
                throw Error("Unsupported language server coordinates.");
              rpc.send({ method: "initialized", params: {} });
              if (this.lang === "python" || tsserver)
                rpc.send({
                  method: "workspace/didChangeConfiguration",
                  params: {
                    settings: tsserver
                      ? {
                          typescript: { disableAutomaticTypeAcquisition: true },
                        }
                      : {
                          python: {
                            pythonPath: path.join(
                              root,
                              ".no-interpreter",
                              "python",
                            ),
                            analysis: {
                              indexing: true,
                              autoSearchPaths: false,
                            },
                          },
                        },
                  },
                });
              resolve({ rpc, root, cap: init.capabilities });
              await rpc.done;
            },
          })
          .then(() => reject(Error("Language server stopped.")), reject)
          .finally(async () => {
            this.close();
            await rm(root, {
              force: true,
              recursive: true,
              maxRetries: 5,
            }).catch(() => {});
          });
      },
    );
  }
  async inspect(p: Position, cancel: AbortSignal): Promise<Inspection> {
    if (!this.files.has(p.path) || family(p.path) !== this.lang)
      throw Error("File outside this index.");
    const line = this.files.get(p.path)?.split("\n")[p.line - 1];
    if (
      !Number.isSafeInteger(p.line) ||
      !Number.isSafeInteger(p.column) ||
      line === undefined ||
      p.column < 0 ||
      p.column >= line.length ||
      /[\uDC00-\uDFFF]/.test(line[p.column])
    )
      throw Error("Invalid source location.");
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.close(), 120000);
    this.idle.unref();
    const { root, rpc, cap } = await (this.ready ??= this.start());
    const signal = AbortSignal.any([
      cancel,
      this.stop.signal,
      AbortSignal.timeout(process.platform === "win32" ? 90000 : 25000),
    ]);
    signal.throwIfAborted();
    const doc = { uri: uri(path.join(root, p.path)) };
    const params = {
      textDocument: doc,
      position: { line: p.line - 1, character: p.column },
    };
    const fresh = !this.opened.has(p.path);
    if (fresh) {
      for (const [name, text] of this.files) {
        if (name !== p.path && !["typescript", "python"].includes(this.lang))
          continue;
        rpc.send({
          method: "textDocument/didOpen",
          params: {
            textDocument: {
              uri: uri(path.join(root, name)),
              languageId: language(name),
              version: 1,
              text,
            },
          },
        });
        this.opened.add(name);
      }
    }
    const hits: Hit[] = [];
    const collect = (kind: Hit["kind"], data: Loc[] | Loc | null) => {
      for (const loc of Array.isArray(data) ? data : data ? [data] : []) {
        try {
          const name = path
            .relative(root, fileURLToPath(loc.targetUri ?? loc.uri ?? ""))
            .split(path.sep)
            .join("/");
          const start = (loc.targetSelectionRange ?? loc.range)?.start;
          const text = start && this.files.get(name)?.split("\n")[start.line];
          if (
            !start ||
            typeof text !== "string" ||
            /[\uDC00-\uDFFF]/.test(text[start.character] ?? "") ||
            !Number.isSafeInteger(start.line) ||
            !Number.isSafeInteger(start.character) ||
            start.character < 0 ||
            start.character > text.length ||
            hits.length >= 120
          )
            continue;
          if (
            !hits.some(
              (h) =>
                h.path === name &&
                h.line === start.line + 1 &&
                h.column === start.character &&
                h.kind === kind,
            )
          )
            hits.push({
              kind,
              path: name,
              side: p.side,
              line: start.line + 1,
              column: start.character,
              text: text.slice(0, 600),
            });
        } catch {
          /* Non-file and external locations are outside this review. */
        }
      }
    };
    const query = <T>(method: string, extra: object = {}) =>
      rpc.request<T>("textDocument/" + method, { ...params, ...extra }, signal);
    for (const delay of fresh ? [100, 400, 1000, 2000, 3000] : [0]) {
      if (delay) await wait(delay, undefined, { signal });
      const def = await query<Loc[]>("definition").catch(() => null);
      collect("Definition", def);
      if (hits.length) break;
    }
    const refs = await query<Loc[]>("references", {
      context: { includeDeclaration: false },
    });
    collect("Reference", refs);
    // Some servers stop at a renamed import. Ask the server about that binding
    // too, so a "use ... as" or "from ... import ... as" leads to its actual uses.
    if (this.lang === "rust" || this.lang === "python") {
      let budget = 20;
      for (const hit of hits
        .filter((h) => h.kind === "Reference")
        .slice(0, 12)) {
        const tail = hit.text.slice(hit.column);
        const alias = tail.match(
          /^[\p{L}\p{N}_]+\s+as\s+([\p{L}_][\p{L}\p{N}_]*)/u,
        );
        if (
          !alias ||
          !/(?:\buse\b|\bimport\b)/.test(hit.text.slice(0, hit.column))
        )
          continue;
        const textDocument = { uri: uri(path.join(root, hit.path)) };
        const position = {
          line: hit.line - 1,
          character: hit.column + alias[0].length - alias[1].length,
        };
        const uses = await rpc
          .request<Loc[]>(
            "textDocument/references",
            { textDocument, position, context: { includeDeclaration: false } },
            signal,
          )
          .catch(() => null);
        collect("Reference", uses);
        if (this.lang !== "rust") continue;
        // rust-analyzer may identify the import alone. A spelling is only a
        // candidate until go-to-definition returns the original declaration.
        const lines = this.files.get(hit.path)!.split("\n");
        for (let line = 0; line < lines.length && budget > 0; line++) {
          if (line === position.line) continue;
          for (const match of lines[line].matchAll(
            /[\p{L}_][\p{L}\p{N}_]*/gu,
          )) {
            if (match[0] !== alias[1] || budget <= 0) continue;
            budget--;
            const start = { line, character: match.index };
            const result = await rpc
              .request<Loc | Loc[]>(
                "textDocument/definition",
                { textDocument, position: start },
                signal,
              )
              .catch(() => null);
            const verified = (Array.isArray(result) ? result : [result]).some(
              (loc) => {
                const target = (loc?.targetSelectionRange ?? loc?.range)?.start;
                let file: string;
                try {
                  file = path
                    .relative(
                      root,
                      fileURLToPath(loc?.targetUri ?? loc?.uri ?? ""),
                    )
                    .split(path.sep)
                    .join("/");
                } catch {
                  return false;
                }
                return (
                  target &&
                  hits.some(
                    (h) =>
                      h.kind === "Definition" &&
                      h.path === file &&
                      h.line === target.line + 1 &&
                      h.column === target.character,
                  )
                );
              },
            );
            if (verified)
              collect("Reference", { uri: textDocument.uri, range: { start } });
          }
        }
      }
    }
    if (cap.implementationProvider)
      collect(
        "Implementation",
        await query<Loc[]>("implementation").catch(() => null),
      );
    if (cap.callHierarchyProvider) {
      const hierarchy = await query<unknown[]>("prepareCallHierarchy").catch(
        () => null,
      );
      if (hierarchy?.[0]) {
        const calls = await rpc
          .request<{ from: Loc; fromRanges: Range[] }[]>(
            "callHierarchy/incomingCalls",
            { item: hierarchy[0] },
            signal,
          )
          .catch(() => null);
        for (const c of calls ?? [])
          for (const range of c.fromRanges ?? [])
            collect("Caller", { uri: c.from.uri, range });
      }
    }
    const hover = await query<{ contents: unknown }>("hover").catch(() => null);
    signal.throwIfAborted();
    const contents = hover?.contents;
    const hint = (Array.isArray(contents) ? contents : [contents])
      .map((c) => (typeof c === "string" ? c : c?.value))
      .filter(Boolean)
      .join("\n")
      .slice(0, 1000);
    return {
      hits,
      hover: hint,
      server: this.server.name,
      warning:
        hits.length >= 120
          ? "First 120 matches shown."
          : !hits.length
            ? "No verified locations. Text matches remain available."
            : undefined,
    };
  }
}
