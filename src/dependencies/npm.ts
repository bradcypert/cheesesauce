type Tarball = { url: string; hash: string; name: string; version: string };
function supported(list: string[] | undefined, current: string) {
  if (!list) return true;
  return (
    !list.includes("!" + current) &&
    (list.every((x) => x.startsWith("!")) || list.includes(current))
  );
}
export function lockedPackages(lock: string) {
  const data = JSON.parse(lock);
  if (![2, 3].includes(data.lockfileVersion) || !data.packages?.[""])
    throw Error("Use a committed npm lockfile (version 2 or 3).");
  const packages = new Map<string, Tarball>();
  for (const [key, item] of Object.entries(data.packages) as [
    string,
    {
      resolved?: string;
      version?: string;
      link?: boolean;
      integrity?: string;
      cpu?: string[];
      os?: string[];
    },
  ][]) {
    if (!key) continue;
    const url = item.resolved,
      integrity = item.integrity;
    if (
      item.link ||
      key.length > 1024 ||
      !key.match(
        /^node_modules\/(?:@[\w.-]+\/)?[\w.-]+(?:\/node_modules\/(?:@[\w.-]+\/)?[\w.-]+)*$/,
      ) ||
      key.split("/").some((p) => p === "." || p === "..") ||
      !url ||
      !/^https:\/\/registry\.npmjs\.org\/(?:@[\w.-]+\/)?[a-zA-Z0-9_-][\w.-]*\/-\/[\w.-]+\.tgz$/.test(
        url,
      ) ||
      new URL(url).href !== url ||
      !integrity ||
      !/^sha512-[a-zA-Z0-9+/]{86}==$/.test(integrity)
    )
      throw Error(
        "Setup supports only public npm registry tarballs pinned with SHA-512. Check " +
          key.slice(0, 160) +
          ".",
      );
    if (
      !supported(item.cpu, process.arch) ||
      !supported(item.os, process.platform)
    )
      continue;
    const hash = Buffer.from(integrity.slice(7), "base64").toString("hex");
    const [name, file] = url
      .slice("https://registry.npmjs.org/".length)
      .split("/-/");
    const version = file.slice(name.split("/").at(-1)!.length + 1, -4);
    if (
      !file.startsWith(name.split("/").at(-1)! + "-") ||
      !version ||
      (item.version && item.version !== version)
    )
      throw Error("Check the pinned npm package version.");
    packages.set(hash, { url, hash, name, version });
  }
  if (packages.size > 3000)
    throw Error("This lockfile exceeds the setup limit.");
  return [...packages.values()];
}
