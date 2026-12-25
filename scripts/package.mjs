import { packager } from "@electron/packager";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";

import { buildWindowsCheck, helper, goServer } from "./windows-check.mjs";
const require = createRequire(import.meta.url);
const pkg = JSON.parse(await readFile("package.json", "utf8"));
const [platform = process.platform, arch = process.arch, root = "."] =
  process.argv.slice(2);
const nativePackage = require.resolve(
  `@openai/codex-${platform}-${arch}/package.json`,
  { paths: [path.resolve(root)] },
);
const vendor = path.join(path.dirname(nativePackage), "vendor");
const target = JSON.parse(await readFile(nativePackage, "utf8"));
if (!target.version.startsWith(pkg.devDependencies["@openai/codex"] + "-"))
  throw Error("Mismatched Codex binary");
await mkdir(".stage", { recursive: true });
await cp("dist", ".stage/dist", { recursive: true });
const { devDependencies, scripts, ...manifest } = pkg;
await writeFile(".stage/package.json", JSON.stringify(manifest));
if (
  platform === "win32" &&
  (process.platform !== "win32" || process.arch !== arch)
)
  buildWindowsCheck(arch);
const [dir] = await packager({
  dir: ".stage",
  out: process.env.PACKAGE_OUTPUT || "release",
  name: pkg.productName,
  platform,
  arch,
  appBundleId: "dev.cheesesauce.desktop",
  electronVersion: devDependencies.electron,
  overwrite: true,
  prune: false,
  asar: true,
  extraResource:
    platform === "win32"
      ? [vendor, helper, goServer, "native/typescript-navigation.cjs"]
      : [vendor],
  osxSign:
    platform === "darwin" && process.platform === "darwin"
      ? { identity: "-", identityValidation: false }
      : undefined,
});
console.log(dir);
