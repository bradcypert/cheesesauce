import { randomUUID } from "node:crypto";
import { git } from "../tasks/git";
import { verifyCheckout, verifyEvidence } from "../reading/fixes";
import type { PullData } from "../reading/types";
import { accountId, type CI, type Delivery, type PullFix } from "./types";
import type { Task } from "../tasks/types";
import type { CodeHost, Target, Remote } from "./host";
import { nextStep, type Preview, type DeliveryAction } from "./types";
import {
  checkText,
  commit,
  commitPreview,
  origin,
  reconcile,
  verifyLocal,
} from "./git";
import { RateLimited, Rejected } from "../issues/tracker";

function same(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}
export class Deliveries {
  private previews = new Map<
    string,
    { preview: Preview; serial: number; tree: string }
  >();
  constructor(private host: CodeHost) {}
  get merges() {
    return this.host.merges;
  }
  private backoff = 0;
  async observe(target: Target, root: string) {
    if (Date.now() < this.backoff)
      throw Error("GitHub rate limit reached. Try again later.");
    try {
      const remote = await this.host.inspect(target);
      const sha = remote.baseHead;
      if (
        !/^[a-f0-9]{40}$/.test(sha) ||
        remote.destination.base !== target.base ||
        remote.destination.repository.toLowerCase() !==
          target.repository.toLowerCase()
      )
        throw Error("Check the repository and named target.");
      if (sha !== target.start) {
        try {
          await git(root, ["cat-file", "-e", sha + "^{commit}"]);
        } catch {
          if (!this.host.fetchHead)
            throw Error(
              "The target branch moved. Fetch the published commit and refresh.",
            );
          await this.host.fetchHead(
            { ...target, branch: target.base, head: sha },
            root,
          );
        }
      }
      return remote;
    } catch (e) {
      if (e instanceof RateLimited) this.backoff = Date.now() + 5 * 60_000;
      throw e;
    }
  }
  async prepareFix(
    root: string,
    data: PullData,
    fix: PullFix,
  ): Promise<Delivery> {
    const { key, head, branch, target: base } = data;
    if (
      !data.mine ||
      data.headRepositoryId !== key.repositoryId ||
      !this.host.author ||
      !/^[a-f0-9]{40}$/.test(head) ||
      branch === base
    )
      throw Error("Choose an open same-repository pull request.");
    await verifyCheckout(root, key.repository);
    await git(root, ["check-ref-format", "refs/heads/" + branch]);
    const target = {
      repository: key.repository,
      head,
      branch,
      base,
      start: head,
      existingPull: key.number,
    };
    const remote = await this.host.inspect(target);
    const d = remote.destination;
    if (
      !remote.existing ||
      remote.existing.number !== key.number ||
      d.host.toLowerCase() !== key.host ||
      d.repositoryId !== key.repositoryId ||
      accountId(d.account) !== key.account ||
      remote.remoteHead !== head ||
      remote.baseHead !== data.base
    )
      throw Error("The PR or publishing account changed. Refresh your PR.");
    try {
      await git(root, ["cat-file", "-e", head + "^{commit}"]);
    } catch {
      if (!this.host.fetchHead)
        throw Error("Fetch the published commit and retry.");
      await this.host.fetchHead(target, root);
    }
    verifyEvidence(fix, await this.host.author(key, head, remote.baseHead));
    return {
      commits: [],
      destination: d,
      pull: remote.existing,
      pushed: head,
      branch,
    };
  }
  async verifyPlan(t: Task) {
    if (!t.fix || !this.host.author || t.delivery?.pushed !== t.base.sha)
      throw Error("Reopen the PR to plan this fix.");
    await verifyCheckout(t.root, t.fix.key.repository);
    const { remote } = await this.inspect(t, t.base.sha);
    verifyEvidence(
      t.fix,
      await this.host.author(t.fix.key, t.base.sha, remote.baseHead),
    );
  }
  // Recover confirmed writes before checking for another target advance.
  // The destination, branch and PR must still identify this publication.
  async reconcileFeature(t: Task, save: () => void) {
    if (!t.combined?.feature) return;
    const d = t.delivery;
    if (!d) return;
    await reconcile(t, save);
    const head = d.commits.at(-1)?.sha;
    if (!head || !d.destination || (!d.pendingDraft && !d.pendingPush)) return;
    const remote = await this.host.inspect(await this.target(t, head));
    if (
      !same(remote.destination, d.destination) ||
      (d.pull && !same(remote.existing, d.pull))
    )
      throw Error("The publication destination changed. Check the PR.");
    if (d.pendingPush && remote.remoteHead === head && head === d.pendingPush) {
      d.pushed = head;
      delete d.pendingPush;
      t.events.push("Verified remote branch at " + head.slice(0, 12));
      save();
      if (d.pull) await this.refreshPublished(t, remote);
      save();
    } else if (d.pendingPush && remote.remoteHead === d.pushed) {
      delete d.pendingPush;
      save();
    }
    if (
      d.pendingDraft &&
      remote.existing &&
      remote.remoteHead === head &&
      d.pushed === head
    ) {
      d.pull = remote.existing;
      d.pendingDraft = false;
      save();
    }
  }
  private async refreshPublished(t: Task, remote: Remote) {
    const d = t.delivery!;
    d.ci = await this.track(t, remote);
    if (!t.combined?.feature || !d.pull || !d.destination) return;
    const current = await this.host
      .lifecycle(d.destination, d.pull, d.branch ?? t.branch)
      .catch(() => undefined);
    if (current?.head === d.pushed) d.lifecycle = current;
  }
  private async track(t: Task, verified?: Remote): Promise<CI> {
    const d = t.delivery!,
      head = d.pushed!;
    const result: CI = { head, checked: Date.now(), state: "unknown" };
    try {
      const remote =
        verified ?? (await this.host.inspect(await this.target(t, head)));
      if (
        !same(remote.destination, d.destination) ||
        !same(remote.existing, d.pull)
      )
        return result;
      if (remote.remoteHead !== head) return { ...result, state: "moved" };
      if (!this.host.author || !d.destination || !d.pull) return result;
      const key = t.fix?.key ?? {
        host: d.destination.host,
        account: accountId(d.destination.account),
        repositoryId: d.destination.repositoryId,
        repository: d.destination.repository,
        number: d.pull.number,
      };
      const { summary, checks, incompleteChecks } = await this.host.author(
        key,
        head,
        remote.baseHead,
      );
      const passed = checks.filter((c) => c.status === "SUCCESS").length;
      const incomplete =
        incompleteChecks ||
        checks.some(
          (c) =>
            !c.failed &&
            !c.pending &&
            !["SUCCESS", "NEUTRAL", "SKIPPED"].includes(c.status),
        );
      return {
        ...result,
        review: summary.review,
        failed: summary.failed,
        running: summary.running,
        passed,
        unanswered: summary.unanswered,
        state: summary.failed.length
          ? "failed"
          : summary.running
            ? "running"
            : incomplete
              ? "unknown"
              : !checks.length
                ? "waiting"
                : passed
                  ? "passed"
                  : "unknown",
      };
    } catch {
      return result;
    }
  }
  private async target(t: Task, head: string): Promise<Target> {
    if (!t.fix && t.base.name === "HEAD")
      throw Error(
        "Choose a published base branch for delivery. This task started from a detached commit.",
      );
    const d = t.delivery;
    if (t.fix && (!d?.branch || !d.pull || !d.destination || !d.pushed))
      throw Error("The PR link is incomplete. Reopen this PR.");
    return {
      repository: await origin({
        folder: t.fix && !t.approved ? t.root : t.folder,
      }),
      branch: d?.branch ?? t.branch,
      base: d?.branch ? d.destination!.base : t.base.name,
      ...(t.fix || (t.combined?.feature && d?.pull)
        ? { existingPull: d!.pull!.number }
        : {}),
      ...(t.fix || (t.combined?.feature && d?.pushed)
        ? { expected: d!.pushed }
        : {}),
      start: t.base.sha,
      head,
    };
  }
  private async inspect(t: Task, head: string) {
    const target = await this.target(t, head);
    const remote = await this.host.inspect(target);
    const d = t.delivery!;
    if (t.combined?.feature && remote.baseHead !== t.base.sha)
      throw Error(
        "The target branch moved since integration testing. Review the new base before publishing this candidate.",
      );
    if (d.destination && !same(remote.destination, d.destination))
      throw Error(
        "Repository, visibility or publishing account changed. Check the original connection.",
      );
    if (d.pull && !same(remote.existing, d.pull))
      throw Error(
        "The linked pull request changed or closed. Check it before continuing.",
      );
    if (remote.remoteHead !== d.pushed && remote.remoteHead !== head)
      throw Error(
        t.fix
          ? "The remote task branch changed. Open the PR and compare new commits before continuing."
          : "The remote task branch changed. Inspect it on the code host. No force push will be attempted.",
      );
    return { target, remote };
  }
  async act(
    t: Task,
    a: DeliveryAction,
    save: () => void,
    revise: () => void,
  ): Promise<Preview | undefined> {
    if (a.type === "trackCI") {
      if (!t.fix || !t.delivery?.pushed || !t.delivery.pull)
        throw Error("No published fix to check.");
      t.delivery.ci = await this.track(t);
      save();
      return;
    }
    if (a.type === "openPull") {
      if (!t.delivery?.pull) throw Error("No linked pull request.");
      await this.host.open(t.delivery.pull);
      return;
    }
    if (a.type === "trackPull" || a.type === "openRelease") {
      const d = t.delivery;
      if (!d?.pull || !d.destination) throw Error("No linked pull request.");
      if (a.type === "openRelease") {
        if (!d.lifecycle?.release) throw Error("No linked release.");
        await this.host.openRelease(d.destination, d.lifecycle.release.tag);
      } else {
        const status = await this.host.lifecycle(
          d.destination,
          d.pull,
          d.branch ?? t.branch,
        );
        const prior = d.lifecycle;
        if (
          status.incomplete &&
          !status.release &&
          status.mergeSha &&
          prior?.mergeSha === status.mergeSha
        ) {
          status.lastVerified = prior.release
            ? { tag: prior.release.tag, checked: prior.checked }
            : prior.lastVerified;
        }
        d.lifecycle = status;
        if (
          (t.feature || t.combined?.feature) &&
          d.pushed &&
          ["draft", "open"].includes(status.stage)
        )
          d.ci = await this.track(t);
        if (d.ci && status.head !== d.ci.head)
          d.ci = { head: d.ci.head, state: "moved", checked: status.checked };
        save();
      }
      return;
    }
    if (a.type !== "prepareDelivery" && a.type !== "confirmDelivery")
      throw Error("Unknown delivery action.");
    const stage = t.delivery?.lifecycle?.stage;
    if (stage === "merged" || stage === "closed")
      throw Error("This pull request is finished. Start a follow-up task.");
    const prior = this.previews.get(t.id);
    this.previews.delete(t.id);
    await reconcile(t, save);
    const head = await verifyLocal(t);
    const d = (t.delivery ??= { commits: [] });
    const step = nextStep(a.tree, d);
    if (a.type === "prepareDelivery") {
      const preview: Preview = { token: randomUUID(), step, head };
      if (step === "commit") {
        if (d.mergeParent) {
          const { remote } = await this.inspect(t, head);
          if (head !== d.pushed || d.mergeParent !== remote.baseHead)
            throw Error("Merge parents changed. Review the update again.");
          Object.assign(preview, remote);
        }
        Object.assign(preview, await commitPreview(t, head));
      } else {
        const { target, remote } = await this.inspect(t, head);
        Object.assign(preview, remote);
        if (remote.remoteHead === head && step === "push") {
          d.pushed = head;
          d.destination = remote.destination;
          if (t.fix || (t.combined?.feature && d.pull))
            d.ci = await this.track(t, remote);
          t.events.push("Verified remote branch at " + head.slice(0, 12));
          save();
        }
        if (remote.existing) {
          d.pull = remote.existing;
          d.pendingDraft = false;
          save();
        }
        preview.step = nextStep(a.tree, d);
        if (preview.step === "draft" && d.pendingDraft)
          throw Error(
            "Draft creation is unconfirmed. Check the host and refresh to reconcile it. No duplicate will be submitted.",
          );
        if (preview.step === "feedback" && t.fix) {
          if (step === "push") return;
          throw Error(
            "Open this PR to select fresh findings and approve a new plan.",
          );
        }
        if (preview.step === "feedback") {
          preview.inbox = await this.host.feedback(target, d.pull!);
        }
      }
      // Only the active approval needs the patch or unselected feedback in memory.
      this.previews.clear();
      this.previews.set(t.id, { preview, tree: a.tree, serial: a.serial });
      return preview;
    }
    const p = prior?.preview;
    if (
      !p ||
      prior?.serial !== a.serial ||
      prior.tree !== a.tree ||
      a.token !== p.token ||
      p.head !== head ||
      p.step !== step
    )
      throw Error("This approval expired. Review the current delivery again.");
    if (step === "commit" || step === "draft") {
      if (
        typeof a.title !== "string" ||
        !a.title.trim() ||
        a.title.length > 200 ||
        /[\r\n\0]/.test(a.title) ||
        typeof a.body !== "string" ||
        a.body.length > 12000 ||
        a.body.includes("\0")
      )
        throw Error(
          "Enter a single-line title and a description up to 12,000 characters.",
        );
      checkText(a.title + "\n" + a.body);
    }
    if (step === "commit") {
      const current = await commitPreview(t, head);
      if (d.mergeParent) {
        const { remote } = await this.inspect(t, head);
        if (
          head !== d.pushed ||
          remote.baseHead !== d.mergeParent ||
          !same(remote.destination, p.destination)
        )
          throw Error("Merge parents changed. Review the update again.");
      }
      if (
        current.mergeParent !== p.mergeParent ||
        current.author !== p.author ||
        current.patch !== p.patch
      )
        throw Error("The author or patch changed. Review again.");
      await commit(
        t,
        head,
        [a.title.trim(), a.body.trim()].filter(Boolean).join("\n\n"),
        save,
      );
      return;
    }
    const { target, remote } = await this.inspect(t, head);
    if (
      !same(remote.destination, p.destination) ||
      remote.baseHead !== p.baseHead ||
      remote.remoteHead !== p.remoteHead ||
      !same(remote.existing, p.existing)
    )
      throw Error(
        "Remote state changed. Refresh and check the destination again.",
      );
    if (step === "push") {
      await verifyLocal(t);
      d.destination = remote.destination;
      if (t.combined?.feature) d.pendingPush = head;
      save();
      await this.host.push(target, t.folder);
      const after = await this.host.inspect(target);
      if (
        after.remoteHead !== head ||
        !same(after.destination, d.destination) ||
        (d.pull && !same(after.existing, d.pull))
      )
        throw Error("Push not confirmed. Refresh to check the branch.");
      d.pushed = head;
      delete d.pendingPush;
      if (t.fix || (t.combined?.feature && d.pull)) {
        d.ci = { head, checked: Date.now(), state: "waiting" };
        save();
        await this.refreshPublished(t, after);
      }
      t.events.push("Pushed " + head.slice(0, 12) + " to " + target.repository);
    } else if (step === "draft") {
      if (d.pendingDraft || remote.existing || remote.remoteHead !== head)
        throw Error("Check the existing pull request before continuing.");
      await verifyLocal(t);
      d.pendingDraft = true;
      save();
      try {
        d.pull = await this.host.draft(target, a.title.trim(), a.body);
        d.pendingDraft = false;
        t.events.push("Opened draft pull request #" + d.pull.number);
      } catch (e) {
        if (e instanceof Rejected) {
          d.pendingDraft = false;
          save();
          throw e;
        }
        throw Error(
          "Draft creation unconfirmed. Refresh to find the existing PR before continuing.",
        );
      }
    } else {
      if (
        !d.pull ||
        !p.inbox ||
        remote.remoteHead !== head ||
        !Array.isArray(a.selection) ||
        !a.selection.length ||
        a.selection.length > 30 ||
        new Set(a.selection).size !== a.selection.length
      )
        throw Error("Select between 1 and 30 items from this pull request.");
      const latest = await this.host.feedback(target, d.pull);
      const items = a.selection.map((id) => {
        const item = p.inbox!.items.find((i) => i.id === id);
        if (
          !item ||
          !same(
            item,
            latest.items.find((i) => i.id === id),
          )
        )
          throw Error("Selected feedback changed. Refresh before sending.");
        return item;
      });
      await verifyLocal(t);
      d.selected = items;
      try {
        revise();
      } catch (e) {
        d.selected = undefined;
        throw e;
      }
      return;
    }
    t.updated = Date.now();
    save();
  }
}
