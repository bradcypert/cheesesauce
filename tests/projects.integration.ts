import { VerifiedStore } from "../src/dependencies/store";
import { Dependencies } from "../src/dependencies/service";
import { repositoryIdentity } from "../src/explore/repository";
import { originStamp } from "../src/projects/runtime";
import type { Task } from "../src/tasks/types";
import { resolveProject } from "../src/projects/discovery";
import { projectChecks, type Project } from "../src/projects/model";
import { projectCheck } from "../src/projects/runner";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  realpathSync,
  writeFileSync,
  readFileSync,
  mkdirSync,
  renameSync,
  rmSync,
  readdirSync,
} from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { executable } from "../src/codex/runtime";
import { IsolatedChecks } from "../src/tasks/checks";
import { git } from "../src/tasks/git";
import { contentPath, NpmToolchain } from "../src/tasks/toolchains";
import { scan } from "../src/projects/discovery";
import { defaults, trialKey } from "../src/projects/model";
import { tryTarget } from "../src/projects/runner";
const win = process.platform === "win32";
const managers = ["npm", "pnpm", "pip", "uv", "go", "cargo"];
for (const { fresh, tool } of [true, false].flatMap((fresh) =>
  managers.map((tool) => ({ fresh, tool })),
)) {
  test(
    (fresh ? "Empty caches · " : "Offline inputs · ") +
      tool +
      " trial and two fresh tasks restore and import a dependency offline",
    async (ctx) => {
      const temp = realpathSync.native(
        mkdtempSync(path.join(tmpdir(), "setup 例 ")),
      );
      ctx.after(() =>
        rmSync(temp, { recursive: true, force: true, maxRetries: 4 }),
      );
      const root = path.join(temp, "repo"),
        dir = path.join(root, "service"),
        inputs = path.join(temp, "offline");
      const write = (file: string, data: string | Buffer) => {
        const name = path.resolve(dir, file);
        mkdirSync(path.dirname(name), { recursive: true });
        writeFileSync(name, data);
      };
      mkdirSync(dir, { recursive: true });
      mkdirSync(inputs);
      const exec = (exe: string, args: string[]) =>
        execFileSync(exe, args, { cwd: dir, encoding: "utf8" });
      const registry = new Map<string, Buffer>();
      const requests: string[] = [];
      const tools = new NpmToolchain(
        new Dependencies(
          new VerifiedStore(
            fresh ? path.join(temp, "empty") : inputs,
            async (url) => {
              requests.push(url);
              const data = registry.get(url);
              assert.ok(data, "Unexpected request " + url);
              return data;
            },
            path.join(temp, "verified"),
          ),
        ),
      );
      if (tool === "npm" || tool === "pnpm") {
        write("package/index.js", "module.exports=42");
        write(
          "package/package.json",
          JSON.stringify({
            name: "sample",
            version: "1.0.0",
            scripts: { install: "exit 7" },
          }),
        );
        exec("tar", ["-czf", "sample.tgz", "package"]);
        const data = readFileSync(path.join(dir, "sample.tgz"));
        const hash = createHash("sha512").update(data).digest();
        const integrity = "sha512-" + hash.toString("base64");
        write(path.join(inputs, contentPath(hash.toString("hex"))), data);
        registry.set(
          "https://registry.npmjs.org/sample/-/sample-1.0.0.tgz",
          data,
        );

        rmSync(path.join(dir, "sample.tgz"));
        const pkg = {
          name: "demo",
          version: "1.0.0",
          dependencies: { sample: "1.0.0" },
          scripts: { test: "node check.js" },
        };
        write("check.js", "if(require('sample')!==42)throw Error('failed')");
        if (tool === "npm")
          write(
            "package-lock.json",
            JSON.stringify({
              lockfileVersion: 3,
              packages: {
                "": pkg,
                "node_modules/sample": {
                  version: "1.0.0",
                  resolved:
                    "https://registry.npmjs.org/sample/-/sample-1.0.0.tgz",
                  integrity,
                },
              },
            }),
          );
        else {
          const index = {
            name: "sample",
            version: "1.0.0",
            requiresBuild: true,
            files: {} as Record<string, unknown>,
          };
          for (const name of ["index.js", "package.json"]) {
            const data = readFileSync(path.join(dir, "package", name));
            const digest = createHash("sha512").update(data).digest(),
              hex = digest.toString("hex");
            index.files[name] = {
              integrity: "sha512-" + digest.toString("base64"),
              size: data.length,
              mode: 420,
              checkedAt: Date.now(),
            };
            write(
              path.join(
                inputs,
                "pnpm/v10/files",
                hex.slice(0, 2),
                hex.slice(2),
              ),
              data,
            );
          }
          const hex = hash.toString("hex");
          write(
            path.join(
              inputs,
              "pnpm/v10/index",
              hex.slice(0, 2),
              hex.slice(2, 64) + "-sample@1.0.0.json",
            ),
            JSON.stringify(index),
          );
          write(
            "pnpm-lock.yaml",
            `lockfileVersion: '9.0'
settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false
importers:
  .:
    dependencies:
      sample:
        specifier: 1.0.0
        version: 1.0.0
packages:
  sample@1.0.0:
    resolution: {integrity: ${integrity}}
snapshots:
  sample@1.0.0: {}
`,
          );
        }
        rmSync(path.join(dir, "package"), { recursive: true });
        write("package.json", JSON.stringify(pkg));
      } else if (tool === "go") {
        write(
          "go.mod",
          "module example.invalid/app\n\ngo 1.20\nrequire example.invalid/sample v1.0.0\n",
        );
        if (fresh) {
          const base =
            "https://proxy.golang.org/example.invalid/sample/@v/v1.0.0";
          const mod = "module example.invalid/sample\n\ngo 1.20\n";
          const src = "package sample\nconst Value=42\n";
          const prefix = "example.invalid/sample@v1.0.0/";
          exec(win ? "python" : "python3", [
            "-c",
            `import zipfile
with zipfile.ZipFile("module.zip","w") as z:
 z.writestr("${prefix}go.mod",${JSON.stringify(mod)})
 z.writestr("${prefix}sample.go",${JSON.stringify(src)})`,
          ]);
          registry.set(
            base + ".zip",
            readFileSync(path.join(dir, "module.zip")),
          );
          registry.set(base + ".mod", Buffer.from(mod));
          rmSync(path.join(dir, "module.zip"));
          const h = (text: string) =>
            createHash("sha256").update(text).digest("hex");
          const sum = (text: string) =>
            "h1:" + createHash("sha256").update(text).digest("base64");
          write(
            "go.sum",
            "example.invalid/sample v1.0.0 " +
              sum(
                h(mod) +
                  "  " +
                  prefix +
                  "go.mod\n" +
                  h(src) +
                  "  " +
                  prefix +
                  "sample.go\n",
              ) +
              "\nexample.invalid/sample v1.0.0/go.mod " +
              sum(h(mod) + "  go.mod\n") +
              "\n",
          );
        } else {
          write(
            "vendor/modules.txt",
            "# example.invalid/sample v1.0.0\n## explicit; go 1.20\nexample.invalid/sample\n",
          );
          write(
            "vendor/example.invalid/sample/sample.go",
            "package sample\nconst Value=42\n",
          );
        }
        write(
          "demo_test.go",
          'package demo\nimport ("testing";"example.invalid/sample")\nfunc TestValue(t *testing.T){if sample.Value!=42{t.Fail()}}',
        );
      } else if (tool === "cargo") {
        write(
          "Cargo.toml",
          '[package]\nname="demo"\nversion="1.0.0"\nedition="2021"\n[dependencies]\nsample="1.0.0"',
        );
        write("src/lib.rs", "#[test] fn demo(){assert_eq!(sample::VALUE,42)}");
        write("vendor/sample/src/lib.rs", "pub const VALUE:i32=42;");
        write(
          "vendor/sample/Cargo.toml",
          '[package]\nname="sample"\nversion="1.0.0"\nedition="2021"',
        );
        write(
          "vendor/sample/.cargo-checksum.json",
          '{"files":{},"package":null}',
        );
        write(
          "Cargo.lock",
          'version = 3\n[[package]]\nname="demo"\nversion="1.0.0"\ndependencies=["sample"]\n[[package]]\nname="sample"\nversion="1.0.0"\nsource="registry+https://github.com/rust-lang/crates.io-index"\n',
        );
        if (fresh) {
          const crate = "sample-1.0.0";
          const location = path.join(dir, crate);
          renameSync(path.join(dir, "vendor/sample"), location);
          rmSync(path.join(location, ".cargo-checksum.json"));
          rmSync(path.join(dir, "vendor"), { recursive: true });
          exec("tar", ["-czf", "sample.crate", crate]);
          const data = readFileSync(path.join(dir, "sample.crate"));
          registry.set(
            "https://static.crates.io/crates/sample/sample-1.0.0.crate",
            data,
          );
          rmSync(location, { recursive: true });
          rmSync(path.join(dir, "sample.crate"));
          write(
            "Cargo.lock",
            readFileSync(path.join(dir, "Cargo.lock"), "utf8") +
              'checksum = "' +
              createHash("sha256").update(data).digest("hex") +
              '"\n',
          );
        }
      } else {
        const wheel = "wheels/sample-1.0-py3-none-any.whl";
        mkdirSync(path.join(dir, "wheels"));
        exec(win ? "python" : "python3", [
          "-c",
          String.raw`import zipfile
with zipfile.ZipFile("${wheel}","w") as z:
 z.writestr("sample.py","value=42")
 z.writestr("sample-1.0.dist-info/WHEEL","Wheel-Version: 1.0\nGenerator: fixture\nRoot-Is-Purelib: true\nTag: py3-none-any\n")
 z.writestr("sample-1.0.dist-info/METADATA","Metadata-Version: 2.1\nName: sample\nVersion: 1.0\n")
 z.writestr("sample-1.0.dist-info/RECORD","sample.py,,\nsample-1.0.dist-info/RECORD,,\n")`,
        ]);
        const hash = createHash("sha256")
          .update(readFileSync(path.join(dir, wheel)))
          .digest("hex");
        const url =
          "https://files.pythonhosted.org/packages/aa/bb/cc/sample-1.0-py3-none-any.whl";
        if (fresh) {
          registry.set(url, readFileSync(path.join(dir, wheel)));
          registry.set(
            "https://pypi.org/pypi/sample/1.0/json",
            Buffer.from(
              JSON.stringify({
                urls: [
                  {
                    filename: path.basename(wheel),
                    url,
                    digests: { sha256: hash },
                  },
                ],
              }),
            ),
          );
          rmSync(path.join(dir, "wheels"), { recursive: true });
        }
        write(
          "test_sample.py",
          "import sample, unittest\nclass TestSample(unittest.TestCase):\n def test_value(self): self.assertEqual(sample.value,42)",
        );
        if (tool === "pip")
          write("requirements.txt", "sample==1.0 --hash=sha256:" + hash);
        else {
          write(
            "pyproject.toml",
            '[project]\nname="demo"\nversion="1.0.0"\nrequires-python=">=3.10"\ndependencies=["sample==1.0"]\n',
          );
          write(
            "uv.lock",
            `version = 1
revision = 3
requires-python = ">=3.10"
[[package]]
name = "demo"
version = "1.0.0"
source = { virtual = "." }
dependencies = [{ name = "sample" }]
[package.metadata]
requires-dist = [{ name = "sample", specifier = "==1.0" }]
[[package]]
name = "sample"
version = "1.0"
source = { registry = "https://pypi.org/simple" }
wheels = [{ url = "${url}", hash = "sha256:${hash}" }]
`,
          );
        }
      }
      await git(root, ["init", "-b", "main"]);
      await git(root, ["add", "."]);
      await git(root, [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=fixture@example.invalid",
        "commit",
        "-m",
        "fixtures",
      ]);
      const tree = (await git(root, ["rev-parse", "HEAD"])).trim();
      const found = await scan(root, tree),
        t = defaults(found)[0];
      assert.equal(t.manager, tool);
      assert.equal(t.restore, true);
      const runner = new IsolatedChecks(
        executable(
          path.resolve(
            "node_modules/@openai/codex-" +
              process.platform +
              "-" +
              process.arch +
              "/vendor",
          ),
        ),
        path.join(temp, "sandbox"),
      );
      const signal = new AbortController().signal;
      const context = {
        root,
        tree,
        inputs: fresh ? undefined : inputs,
        scope: "fixture",
        targets: [t],
        active: () => true,
      };
      const downloads = tools.dependencies;
      const report = await downloads.handle(context, signal);
      assert.equal(
        report.directories[0].problem,
        undefined,
        JSON.stringify(report),
      );
      assert.equal(requests.length, 0);
      if (fresh) {
        assert.ok(report.approval, JSON.stringify(report));
        const ready = await downloads.handle(context, signal, report.approval);
        assert.equal(ready.failure, undefined, JSON.stringify(ready));
        assert.equal(ready.downloads.length, 0);
        assert.equal(requests.length, tool === "go" || tool === "pip" ? 2 : 1);
        registry.clear();
        requests.length = 0;
      } else assert.equal(report.downloads.length, 0);
      const trial = await tryTarget(
        {
          root,
          tree,
          inputs: context.inputs,
          runner,
          temp,
          signal,
          dependencies: tools.dependencies,
        },
        t,
        trialKey(t, found[0], inputs),
      );
      assert.equal(trial.status, "passed", trial.output);
      const identity = await repositoryIdentity(root);
      const project: Project = {
        name: "Demo",
        branch: "main",
        targets: [t],
        links: [],
        id: "demo",
        version: 1,
        root,
        identity,
        origin: await originStamp(root),
        inputs: context.inputs,
        trials: [trial],
        updated: Date.now(),
      };
      const outcomes = await Promise.allSettled(
        [1, 2].map(async (attempt) => {
          const snapshot = await resolveProject(project, tree);
          const task = {
            root,
            project: snapshot,
            checkoutIdentity: identity,
            plan: { checks: projectChecks(snapshot) },
            run: { tree, options: { repairs: 0 } },
          } as Task;
          let log = "";
          const result = await projectCheck(
            task,
            runner,
            tools,
            task.plan.checks[0],
            signal,
            (c) => (log += c),
          ).catch((cause) => {
            throw new Error(`Parallel check ${attempt} failed\n${log}`, {
              cause,
            });
          });
          assert.equal(result.status, "passed", log);
          assert.equal((await git(root, ["status", "--porcelain"])).trim(), "");
        }),
      );
      // Keep the temporary checkout alive until both workers have exited.
      for (const result of outcomes)
        if (result.status === "rejected") throw result.reason;
      assert.equal(requests.length, 0);
      assert.equal(
        readdirSync(temp).some((x) => x.startsWith("project-")),
        false,
      );
    },
  );
}
