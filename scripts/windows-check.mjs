import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";

export const helper = "release/native/windows-check.exe";
export const goServer = "release/native/review-go.exe";
export function buildWindowsCheck(arch) {
  mkdirSync("release/native", { recursive: true });
  const goarch = { x64: "amd64", arm64: "arm64" }[arch];
  if (!goarch) throw Error("Unsupported Windows architecture.");
  execFileSync(
    "go",
    ["build", "-trimpath", "-o", goServer, "native/go-navigation.go"],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        GOOS: "windows",
        GOARCH: goarch,
        CGO_ENABLED: "0",
        GOWORK: "off",
        GOPROXY: "off",
        GOTOOLCHAIN: "local",
      },
    },
  );
  const args = [
    "-O2",
    "native/windows-check.c",
    "-o",
    helper,
    "-luserenv",
    "-ladvapi32",
  ];
  if (process.platform === "win32" && arch === process.arch) {
    execFileSync("clang", args, { stdio: "inherit" });
  } else {
    const cpu = { x64: "x86_64", arm64: "aarch64" }[arch];
    if (!cpu) throw Error("Unsupported Windows architecture.");
    execFileSync(
      "zig",
      ["cc", "-target", cpu + "-windows-gnu", "-municode", "-s", ...args],
      { stdio: "inherit" },
    );
  }
}
if (process.platform === "win32") buildWindowsCheck(process.arch);
