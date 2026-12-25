import { existsSync } from "node:fs";
import { cp, copyFile, readdir, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { homedir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
export function language(file: string) {
  if (/\.[cm]?tsx?$/i.test(file)) return "typescript";
  if (/\.[cm]?jsx?$/i.test(file)) return "javascript";
  if (/\.go$/i.test(file)) return "go";
  if (/\.rs$/i.test(file)) return "rust";
  if (/\.pyi?$/i.test(file)) return "python";
  return "";
}
export function family(file: string) {
  const lang = language(file);
  return lang === "javascript" ? "typescript" : lang;
}
const win = process.platform === "win32";
const names: Record<string, string> = {
  typescript: "typescript-language-server",
  go: "gopls",
  rust: "rust-analyzer",
  python: "pyright-langserver",
};
const directories = () =>
  [
    process.env.CHEESESAUCE_LSP_DIR,
    ...(process.env.PATH ?? "").split(path.delimiter),
    path.join(homedir(), "go/bin"),
    path.join(homedir(), ".cargo/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
  ].filter((p): p is string => !!p && path.isAbsolute(p));
function binary(name: string) {
  return directories()
    .map((d) => path.join(d, name + (win ? ".exe" : "")))
    .find((p) => existsSync(p));
}
// Only the desktop environment selects executables. Never search relative to a reviewed project.
export async function serverFor(lang: string) {
  const name = names[lang];
  if (!name) return;
  if (win && lang === "go") {
    const resources = (process as NodeJS.Process & { resourcesPath?: string })
      .resourcesPath;
    const exe = path.join(
      resources && !process.defaultApp
        ? resources
        : path.resolve("release/native"),
      "review-go.exe",
    );
    if (existsSync(exe))
      return { name: "Cheesesauce Go (go/types)", exe, modules: "" };
    return;
  }
  if (lang === "go" || lang === "rust") {
    let exe = binary(name);
    if (lang === "rust" && exe) {
      // Homebrew and Cargo both ship launchers. Resolve the matching toolchain
      // before the review gets an empty HOME and loses network access.
      const rustup = path.join(
        path.dirname(exe),
        win ? "rustup.exe" : "rustup",
      );
      if (existsSync(rustup)) {
        exe = await promisify(execFile)(rustup, ["which", name], {
          cwd: homedir(),
          env: { ...process.env, RUSTUP_AUTO_INSTALL: "0" },
          timeout: 4000,
        })
          .then((r) => r.stdout.trim())
          .catch(() => undefined);
        if (!exe && !win && existsSync("/usr/bin/rust-analyzer"))
          exe = "/usr/bin/rust-analyzer";
      }
    }
    if (!exe || !path.isAbsolute(exe) || !existsSync(exe)) return;
    return { name, exe: await realpath(exe), modules: "" };
  }
  const node = binary("node");
  if (!node) return;
  const pkg = lang === "python" ? "pyright" : "typescript-language-server";
  for (const d of directories()) {
    const direct = path.join(d, name);
    const via = existsSync(direct)
      ? path.resolve(
          path.dirname(await realpath(direct)),
          "..",
          ...(lang === "typescript" ? [".."] : []),
        )
      : "";
    for (const modules of [
      path.join(d, "node_modules"),
      path.join(d, "../lib/node_modules"),
      via,
    ]) {
      if (
        win &&
        lang === "typescript" &&
        modules &&
        existsSync(path.join(modules, "typescript/lib/typescript.js"))
      )
        return {
          name: "Cheesesauce TypeScript language service",
          exe: await realpath(node),
          modules,
        };
      if (
        modules &&
        existsSync(path.join(modules, pkg, "package.json")) &&
        (lang === "python" ||
          existsSync(path.join(modules, "typescript/lib/tsserver.js")))
      )
        return { name, exe: await realpath(node), modules };
    }
  }
}
export type Server = NonNullable<Awaited<ReturnType<typeof serverFor>>>;
export async function prepare(
  lang: string,
  server: Server,
  scratch: string,
  env: NodeJS.ProcessEnv,
) {
  const { exe, modules } = server;
  const node = win ? path.join(scratch, "runtime/node.exe") : exe;
  env.PATH = [
    win ? path.join(scratch, "runtime") : path.dirname(exe),
    ...directories().filter(
      (d) => !d.includes(".cargo") && !d.includes("shims"),
    ),
  ].join(path.delimiter);
  // Do not let interpreter discovery execute a reviewed sitecustomize.py.
  if (lang === "python") {
    if (win) env.PATH = path.dirname(node);
    env.PYTHONSAFEPATH = "1";
    env.PYTHONNOUSERSITE = "1";
  }
  env.GOPROXY = "off";
  env.GOWORK = "off";
  env.GOENV = "off";
  env.GOTOOLCHAIN = "local";
  env.GOFLAGS = "-mod=readonly";
  env.CGO_ENABLED = "0";
  env.GOCACHE = path.join(scratch, "cache");
  env.CARGO_NET_OFFLINE = "true";
  env.RAYON_NUM_THREADS = "2";
  env.GOMAXPROCS = "3";
  if (!modules) {
    if (!win) return { exe, args: [] };
    if (lang === "rust") {
      for (const name of await readdir(path.dirname(exe))) {
        if (/^rustc_driver-.*\.dll$/i.test(name))
          await copyFile(
            path.join(path.dirname(exe), name),
            path.join(scratch, name),
          );
      }
    }
    const dst = path.join(scratch, path.basename(exe));
    await copyFile(exe, dst);
    return { exe: dst, args: [] };
  }
  env.NODE_OPTIONS = "--preserve-symlinks --preserve-symlinks-main";
  // Stop Node's package scope walk before it reaches inaccessible ancestors.
  await writeFile(path.join(scratch, "package.json"), '{"private":true}', {
    flag: "wx",
  });
  if (win && lang === "typescript") {
    const target = path.join(scratch, "typescript-navigation.cjs");
    const resources = (process as NodeJS.Process & { resourcesPath?: string })
      .resourcesPath;
    const base =
      resources && !process.defaultApp ? resources : path.resolve("native");
    await copyFile(path.join(base, "typescript-navigation.cjs"), target);
    const lib = path.join("typescript", "lib", "typescript.js");
    await cp(path.join(modules, lib), path.join(scratch, "node_modules", lib));
    return { exe: node, args: [target] };
  }
  const packages =
    lang === "typescript"
      ? ["typescript", "typescript-language-server"]
      : ["pyright"];
  for (const pkg of packages)
    await cp(path.join(modules, pkg), path.join(scratch, "node_modules", pkg), {
      recursive: true,
      dereference: true,
    });
  const script =
    lang === "typescript"
      ? "typescript-language-server/lib/cli.mjs"
      : "pyright/langserver.index.js";
  const args = [path.join(scratch, "node_modules", script), "--stdio"];
  // Node treats socket pairs as network connections. Inside isolation, give it ordinary pipes.
  if (!win)
    return {
      exe: "/bin/sh",
      args: [
        "-c",
        '/bin/cat | PATH="$1" "$2" "$3" --stdio | /bin/cat',
        "lsp",
        path.dirname(node),
        node,
        args[0],
      ],
    };
  if (lang === "python") {
    // Pyright normally shells out to probe for an interpreter. Review copies
    // are static and intentionally have neither an interpreter nor a shell.
    const init = path.join(scratch, "static-python.cjs");
    await writeFile(
      init,
      [
        'const cp = require("node:child_process");',
        'cp.execFileSync = cp.execSync = () => { throw Object.assign(new Error("No Python interpreter in review"), {code:"ENOENT"}) };',
        'const os = require("node:os");',
        "os.tmpdir = () => " + JSON.stringify(await realpath(scratch)) + ";",
        'require("node:module").syncBuiltinESMExports();',
      ].join("\n"),
      { flag: "wx" },
    );
    args.unshift("--require", init);
  }
  return { exe: node, args };
}
export async function configure(
  root: string,
  lang: string,
  files: Map<string, string>,
) {
  const put = (p: string, x: string) =>
    writeFile(path.join(root, p), x, { flag: "wx" });
  // Use inert project descriptions. Do not import workspace settings, build scripts, hooks or plugins.
  if (lang === "python")
    await put(
      "pyrightconfig.json",
      JSON.stringify({
        pythonVersion: "3.12",
        include: ["."],
        autoSearchPaths: false,
        typeCheckingMode: "off",
      }),
    );
  if (lang === "typescript")
    await put(
      "tsconfig.json",
      JSON.stringify({
        compilerOptions: {
          allowJs: true,
          checkJs: true,
          noEmit: true,
          skipLibCheck: true,
          module: "esnext",
          moduleResolution: "node",
          target: "es2022",
          jsx: "preserve",
          types: [],
        },
        include: ["**/*"],
      }),
    );
  if (lang === "go") {
    const id =
      files.get("go.mod")?.match(/^module\s+([a-zA-Z0-9._/-]+)\s*$/m)?.[1] ??
      "review.local/snapshot";
    await put("go.mod", "module " + id + "\n\ngo 1.21\n");
  }
  if (lang === "rust") {
    const paths = [...files.keys()].filter((p) => p.endsWith(".rs"));
    const roots = paths.filter((p) => /(^|\/)(lib|main)\.rs$/.test(p));
    await put(
      "rust-project.json",
      JSON.stringify({
        crates: (roots.length ? roots : paths.slice(0, 1)).map(
          (root_module) => ({
            root_module,
            edition: "2021",
            deps: [],
            cfg: [],
            env: {},
            is_workspace_member: true,
          }),
        ),
      }),
    );
  }
}
