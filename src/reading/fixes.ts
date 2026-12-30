import { createHash, randomUUID } from "node:crypto";
import type { Audience } from "../workspace/model";
import type { AuthorHost } from "./host";
import type {
  AuthorDetails,
  FixPreview,
  FixRequest,
  PullData,
  Response,
} from "./types";
import { accountId, type PullFix, type Signal } from "../delivery/types";
import { checkText, origin, verifyLocal } from "../delivery/git";
import { git } from "../tasks/git";
import { assigned, type Task } from "../tasks/types";
import type { Tasks } from "../tasks/service";

function fingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function verifyEvidence(fix: PullFix, details: AuthorDetails) {
  const current = new Set(
    [
      ...details.checks.filter((c) => c.failed),
      ...details.threads.filter((t) => !t.resolved && !t.incomplete),
    ].map(fingerprint),
  );
  if (
    !fix.fingerprints.length ||
    fix.fingerprints.some((id) => !current.has(id))
  )
    throw Error(
      "Selected feedback changed. Refresh the PR and choose current findings.",
    );
}
export async function verifyCheckout(root: string, repository: string) {
  const urls = await Promise.all([
    origin({ folder: root }),
    origin({ folder: root }, false),
  ]);
  if (urls.some((name) => name.toLowerCase() !== repository.toLowerCase()))
    throw Error(
      "Choose a checkout with " + repository + " as its GitHub origin.",
    );
}
export async function verifyLinked(t: Task, head: string) {
  if (
    (await verifyLocal(t)) !== head ||
    (await git(t.folder, ["status", "--porcelain"])) ||
    (await git(t.folder, ["rev-parse", "HEAD^{tree}"])).trim() !==
      t.revision?.tree
  )
    throw Error(
      "The linked task has local changes. Choose a checkout for a separate fix.",
    );
}

type LocalTasks = Pick<Tasks, "list" | "checkout" | "startFix">;
export class FixSession {
  private preview?: { view: FixPreview; fix: PullFix; linked?: Task };
  constructor(
    private data: PullData,
    private host: AuthorHost,
    private tasks: LocalTasks,
    private owner: Audience,
    private active: () => boolean,
  ) {}
  comparison() {
    const { key, head } = this.data;
    const t = this.tasks
      .list()
      .find(
        (t) =>
          t.account === this.owner.account &&
          t.provider === this.owner.provider &&
          t.fix?.key.host === key.host &&
          t.fix.key.repositoryId === key.repositoryId &&
          t.fix.key.account === key.account &&
          t.fix.key.number === key.number &&
          t.delivery?.pushed,
      );
    if (!t?.fix) return;
    const published = t.delivery!.pushed === head;
    const from = published ? t.base.sha : t.delivery!.pushed!;
    if (from === head) return;
    return {
      from,
      published,
      threads: published
        ? t.fix.items
            .filter((i) => i.id.startsWith("thread-"))
            .map((i) => i.id.slice(7))
        : [],
    };
  }
  linked() {
    const { key, head, branch, target } = this.data;
    return this.tasks.list().find((t) => {
      const d = t.delivery,
        dest = d?.destination;
      return (
        t.provider === this.owner.provider &&
        t.account === this.owner.account &&
        !t.archived &&
        t.phase === "review" &&
        !!t.revision &&
        t.revision.tree === t.review?.accepted &&
        !t.changed &&
        !d?.pendingCommit &&
        d?.pushed === head &&
        d.commits.at(-1)?.sha === head &&
        d.commits.at(-1)?.tree === t.revision.tree &&
        (d.branch ?? t.branch) === branch &&
        dest?.host.toLowerCase() === key.host &&
        dest.base === target &&
        dest.repositoryId === key.repositoryId &&
        accountId(dest.account) === key.account &&
        d.pull?.number === key.number
      );
    });
  }
  async handle(req: FixRequest): Promise<Response> {
    const { key, head, authorDetails: info } = this.data;
    if (
      !this.data.mine ||
      !info ||
      this.data.headRepositoryId !== key.repositoryId
    )
      throw Error("Local fixes require your own same-repository PR.");
    const prior = this.preview;
    this.preview = undefined;
    if (req.type === "startFix") {
      if (
        !prior ||
        prior.view.token !== req.token ||
        !this.active() ||
        (prior.linked && prior.linked !== this.linked())
      )
        throw Error("Preview this fix again.");
      const { root, model } = prior.view;
      return {
        taskId: await this.tasks.startFix(
          this.owner,
          model,
          root,
          this.data,
          prior.fix,
          prior.linked,
          this.active,
          prior.view.executor,
        ),
      };
    }
    const linked = req.checkout ? undefined : this.linked();
    const root = linked?.root ?? this.tasks.checkout(req.checkout);
    await verifyCheckout(root, key.repository);
    if (linked) await verifyLinked(linked, head);
    const { checks, threads, logs } = req.selection;
    if (
      ![checks, threads, logs].every(
        (a) =>
          Array.isArray(a) &&
          a.length <= 30 &&
          new Set<unknown>(a).size === a.length,
      ) ||
      (!checks.length && !threads.length) ||
      checks.length + threads.length > 30 ||
      logs.some((i) => !checks.includes(i))
    )
      throw Error("Select between 1 and 30 distinct findings.");
    const items: Signal[] = [],
      fingerprints: string[] = [];
    for (const i of checks) {
      const c = info.checks[i];
      if (!Number.isInteger(i) || !c?.failed)
        throw Error("Choose a failed check.");
      const log =
        c.job && logs.includes(i)
          ? await this.host.log(this.data, c.job)
          : undefined;
      items.push({
        id: "check-" + i,
        kind: "check",
        title: c.name + " · " + c.status,
        text:
          [c.details, log].filter(Boolean).join("\n\n") ||
          "No diagnostic output.",
      });
      fingerprints.push(fingerprint(c));
    }
    for (const id of threads) {
      const t = info.threads.find((t) => t.id === id);
      if (!t || t.resolved || t.incomplete)
        throw Error("Choose a complete, open conversation.");
      items.push({
        id: "thread-" + id,
        kind: "comment",
        title:
          t.path +
          (t.line ? ":" + t.line : "") +
          (t.outdated
            ? " (outdated)"
            : t.side === "old"
              ? " · original"
              : " · current"),
        path: t.path,
        line: t.line,
        text: t.comments
          .map((c) => "@" + c.author + "\n" + c.body)
          .join("\n\n"),
      });
      fingerprints.push(fingerprint(t));
    }
    const title = ("Fix PR #" + key.number + " · " + this.data.title).slice(
      0,
      200,
    );
    const fix = { key, title, items, fingerprints };
    if (JSON.stringify(items).length > 64000)
      throw Error("Choose fewer findings for this fix.");
    checkText([title, ...items.flatMap((i) => [i.title, i.text])].join("\n"));
    verifyEvidence(fix, await this.host.details(this.data));
    if (!this.active()) throw Error("Review closed.");
    const view = {
      token: randomUUID(),
      root,
      linked: linked?.id,
      title,
      model: linked?.model ?? req.model,
      executor: linked ? assigned(linked) : req.executor,
      items,
    };
    this.preview = { view, fix, linked };
    return { fix: view };
  }
}
