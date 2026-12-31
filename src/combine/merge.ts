import { createHash } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { git, blob, permitted, MergeConflict } from "../tasks/git";
import { taskFileLimit } from "../tasks/sources";
import { checkText } from "../delivery/git";
import type { Task } from "../tasks/types";
import type { Selection, Preview, Combined, Conflict, FileInfo } from "./types";

type Edit = { index: number; old: string; next: string; mode: string };
type Output = { path: string; mode: string; body: string | null };
export const digest = (data: unknown) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
export function validateText(
  text: string | null,
  file: string,
  limit = 256000,
) {
  if (text === null) return;
  if (
    typeof text !== "string" ||
    Buffer.byteLength(text) > limit ||
    /[\0\uFFFD]/.test(text) ||
    !text.isWellFormed()
  )
    throw Error(
      "Expected UTF-8 text up to " + limit / 1000 + " KB for " + file,
    );
  if (/^(<<<<<<< |>>>>>>> )/m.test(text))
    throw Error("Remove conflict markers from " + file);
  checkText(text);
}

async function changes(tasks: Task[]) {
  const files = new Map<string, Edit[]>(),
    names = new Map<string, string>();
  const normalize = (p: string) => p.normalize().toLowerCase();
  for (const [index, t] of tasks.entries()) {
    const parts = (
      await git(t.root, [
        "diff",
        "--raw",
        "-z",
        "--no-abbrev",
        "--find-renames",
        "--no-ext-diff",
        "--no-textconv",
        t.feature?.start ?? t.base.sha,
        t.revision!.tree,
        "--",
      ])
    ).split("\0");
    for (let i = 0; i < parts.length - 1; i += 2) {
      const [before, after, old, next, status] = parts[i].slice(1).split(" "),
        file = parts[i + 1];
      if (
        !["A", "D", "M"].includes(status) ||
        !permitted(file) ||
        file.trim() !== file ||
        file.includes("\uFFFD") ||
        ![before, after].every((mode) =>
          /^(000000|100644|100755)$/.test(mode),
        ) ||
        (status === "M" && before !== after)
      )
        throw Error(
          "Cannot combine " +
            file +
            ". Use regular text edits without renames, restricted paths or mode changes.",
        );
      const mode = after === "000000" ? before : after;
      const edits = files.get(file) ?? [];
      if (edits.length && edits[0].mode !== mode)
        throw Error("Incompatible file permissions for " + file);
      const key = normalize(file);
      for (const [other, original] of names)
        if (
          original !== file &&
          (key === other ||
            key.startsWith(other + "/") ||
            other.startsWith(key + "/"))
        )
          throw Error("Ambiguous paths: " + original + " and " + file);
      names.set(key, file);
      edits.push({ index, old, next, mode });
      files.set(file, edits);
      if (files.size > 60)
        throw Error("Combine up to 60 changed files at once.");
    }
  }
  return files;
}

// A three-way text merge runs outside the repository. No custom repository
// merge drivers, hooks, staging area or checkout participate in the preview.
async function merge(dir: string, base: string, left: string, right: string) {
  const names = ["current", "base", "incoming"];
  await Promise.all(
    [left, base, right].map((text, i) =>
      writeFile(path.join(dir, names[i]), text, { mode: 0o600 }),
    ),
  );
  try {
    return {
      clean: await git(dir, ["merge-file", "--stdout", "--diff3", ...names]),
    };
  } catch (e) {
    if (!(e instanceof MergeConflict)) throw e;
    // Preserve the non-conflicting edits from both sides for either choice.
    const preferred: [string, string] = await Promise.all([
      git(dir, ["merge-file", "--stdout", "--ours", ...names]),
      git(dir, ["merge-file", "--stdout", "--theirs", ...names]),
    ]);
    return { preferred };
  }
}

export async function preview(tasks: Task[], selection: Selection) {
  const dir = await mkdtemp(path.join(tmpdir(), "cheesesauce-compare-"));
  const files: Preview["files"] = [],
    output: Output[] = [],
    approved: Combined["resolutions"] = [];
  let size = 0;
  const first = tasks[0];
  const read = async (oid: string, file: string) => {
    if (/^0+$/.test(oid)) return null;
    const value = await blob(first, oid, taskFileLimit).catch(() => {
      throw Error("Cannot read " + file + ". Use UTF-8 files up to 4 MB.");
    });
    size += Buffer.byteLength(value);
    if (size > 4 * 1024 * 1024)
      throw Error("Selection exceeds 4 MB. Choose fewer tasks.");
    validateText(value, file, taskFileLimit);
    return value;
  };
  try {
    for (const [file, edits] of await changes(tasks)) {
      const original = await read(edits[0].old, file);
      let value = await read(edits[0].next, file),
        conflict: Conflict | undefined;
      let kind: FileInfo["kind"] =
        edits.length > 1 ? "Identical" : "Independent";
      const contributors = edits.map((e) => e.index);
      const seen = new Set<string>();
      for (const [n, edit] of edits.entries()) {
        const pair = edit.old + ":" + edit.next;
        if (n === 0 || (!tasks[edit.index].feature?.start && seen.has(pair))) {
          seen.add(pair);
          continue;
        }
        seen.add(pair);
        const base =
          edit.old === edits[0].old ? original : await read(edit.old, file);
        const right = await read(edit.next, file);
        if (right === value) continue;
        const merged =
          base !== null && value !== null && right !== null && value !== base
            ? await merge(dir, base, value, right)
            : undefined;
        const clean = value === base ? right : merged?.clean;
        if (clean !== undefined) {
          value = clean;
          if (kind !== "Resolved") kind = "Clean overlap";
          continue;
        }
        const key = digest([
          first.base.sha,
          selection.picks,
          file,
          edit.index,
          base,
          value,
          right,
        ]);
        const decided = selection.resolutions.find((r) => r.key === key);
        if (!decided) {
          conflict = {
            key,
            base,
            left: value,
            right,
            incoming: edit.index,
            prior: contributors.slice(0, n),
            preferred: merged?.preferred,
          };
          kind = "Conflict";
          break;
        }
        if (decided.result === null && value !== null && right !== null)
          throw Error("Deletion was not part of the conflict.");
        validateText(decided.result, file);
        approved.push({ path: file, key, result: decided.result });
        value = decided.result;
        kind = "Resolved";
      }
      validateText(value, file, taskFileLimit);
      files.push({
        path: file,
        contributors,
        kind,
        conflict,
        result: conflict ? undefined : value,
      });
      if (!conflict && value !== original)
        output.push({ path: file, mode: edits[0].mode, body: value });
    }
    if (approved.length !== selection.resolutions.length)
      throw Error(
        "A resolution is no longer current. Preview these tasks again.",
      );
    const stamp = digest([
      selection.picks,
      first.base,
      first.checkoutIdentity,
      files,
      approved,
    ]);
    return { files, stamp, output, approved };
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
}

// Build an exact tree in a private index. Hashing literal text prevents
// attributes and newline conversion from changing the approved resolution.
export async function writeTree(first: Task, files: Output[]) {
  if (!files.length) throw Error("The combined result has no changes.");
  const dir = await mkdtemp(path.join(tmpdir(), "cheesesauce-index-"));
  const env = {
    GIT_INDEX_FILE: path.join(dir, "index"),
    GIT_LITERAL_PATHSPECS: "1",
  };
  const run = (...args: string[]) => git(first.root, args, env);
  try {
    await run("read-tree", first.base.sha);
    for (const file of files) {
      if (file.body === null) {
        await run("update-index", "--force-remove", "--", file.path);
        continue;
      }
      const tmp = path.join(dir, "content");
      await writeFile(tmp, file.body, { mode: 0o600 });
      const oid = (
        await run("hash-object", "-w", "--no-filters", "--", tmp)
      ).trim();
      await run(
        "update-index",
        "--add",
        "--cacheinfo",
        file.mode,
        oid,
        file.path,
      );
    }
    return (await run("write-tree")).trim();
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
}

// Only the contribution's paths participate. Other files on the updated
// target stay byte-for-byte as they are in the target commit.
export async function replayContribution(
  source: Task,
  target: string,
  resolutions: Selection["resolutions"],
) {
  const start = source.feature?.start ?? source.base.sha;
  const original = await preview([source], {
    picks: [{ id: source.id, tree: source.revision!.tree }],
    resolutions: [],
  });
  const output: Output[] = [],
    files: Preview["files"] = [];
  const dir = await mkdtemp(path.join(tmpdir(), "cheesesauce-replay-"));
  const supplied: string[] = [];
  const keys = new Set<string>();
  async function version(tree: string, file: Output) {
    const row = await git(source.root, [
      "--literal-pathspecs",
      "ls-tree",
      "-z",
      tree,
      "--",
      file.path,
    ]);
    if (!row) return null;
    const [mode, type, id] = row.split("\t")[0].split(" ");
    if (
      mode !== file.mode ||
      type !== "blob" ||
      row.split("\t")[1] !== file.path + "\0"
    )
      throw Error(
        "File type or permissions changed on the target for " + file.path,
      );
    const value = await blob(source, id);
    validateText(value, file.path);
    return value;
  }
  try {
    for (const file of original.output) {
      const [base, left] = await Promise.all([
        version(start, file),
        version(target, file),
      ]);
      const right = file.body;
      if (left === right) {
        supplied.push(file.path);
        continue;
      }
      let value: string | null | undefined;
      if (base === left) value = right;
      else {
        const mergeResult =
          base !== null && left !== null && right !== null
            ? await merge(dir, base, left, right)
            : undefined;
        value = mergeResult?.clean;
        if (value === undefined) {
          const key = digest([
            source.id,
            source.revision!.tree,
            start,
            target,
            file.path,
            base,
            left,
            right,
          ]);
          const resolution = resolutions.find((r) => r.key === key);
          if (!resolution) {
            files.push({
              path: file.path,
              contributors: [0, 1],
              kind: "Conflict",
              conflict: {
                key,
                draftIndex: digest(["target draft", source.id, file.path]),
                base,
                left,
                right,
                prior: [0],
                incoming: 1,
                preferred: mergeResult?.preferred,
              },
            });
            continue;
          }
          if (resolution.result === null && left !== null && right !== null)
            throw Error("Deletion was not part of the conflict.");
          value = resolution.result;
          keys.add(key);
        }
      }
      validateText(value, file.path);
      if (value !== left) output.push({ ...file, body: value });
    }
    if (keys.size !== resolutions.length)
      throw Error("A resolution expired. Compare the target again.");
    return { files, output, supplied };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
