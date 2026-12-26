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
for (const tool of ["npm", "pnpm", "pip", "uv", "go", "cargo"]) {
  test(
    tool + " trial and two fresh tasks restore and import a dependency offline",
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
        write("package.json", JSON.stringify(pkg));
      } else if (tool === "go") {
        write(
          "go.mod",
          "module example.invalid/app\n\ngo 1.20\nrequire example.invalid/sample v1.0.0\n",
        );
        write(
          "vendor/modules.txt",
          "# example.invalid/sample v1.0.0\n## explicit; go 1.20\nexample.invalid/sample\n",
        );
        write(
          "vendor/example.invalid/sample/sample.go",
          "package sample\nconst Value=42\n",
        );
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
wheels = [{ url = "https://example.invalid/sample-1.0-py3-none-any.whl", hash = "sha256:${hash}" }]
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
      const trial = await tryTarget(
        {
          root,
          tree,
          inputs,
          runner,
          temp,
          signal,
          npm: new NpmToolchain(inputs),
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
        inputs,
        trials: [trial],
        updated: Date.now(),
      };
      for (let i = 0; i < 2; i++) {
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
          new NpmToolchain(inputs),
          false,
          task.plan.checks[0],
          signal,
          (c) => (log += c),
        );
        assert.equal(result.status, "passed", log);
        assert.equal((await git(root, ["status", "--porcelain"])).trim(), "");
        assert.equal(
          readdirSync(temp).some((x) => x.startsWith("project-")),
          false,
        );
      }
    },
  );
}
