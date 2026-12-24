import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";
await mkdir("dist", { recursive: true });
await Promise.all([
  build({
    entryPoints: ["src/main.ts", "src/preload.ts"],
    outdir: "dist",
    format: "cjs",
    outExtension: { ".js": ".cjs" },
    bundle: true,
    platform: "node",
    target: "node24",
    external: ["electron"],
  }),
  build({
    entryPoints: [
      "src/ui.tsx",
      "src/style.css",
      "src/phone/mobile.tsx",
      "src/phone/mobile.css",
    ],
    entryNames: "[name]",
    outdir: "dist",
    bundle: true,
    minify: true,
    loader: { ".woff2": "file" },
    target: "chrome138",
  }),
  copyFile("src/index.html", "dist/index.html"),
]);
