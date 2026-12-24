import { randomUUID } from "node:crypto";
import type { Task } from "../tasks/types";
import type { CodeHost, Target } from "./host";
import { nextStep, type Preview, type DeliveryAction } from "./types";
import {
  checkText,
  commit,
  commitPreview,
  origin,
  reconcile,
  verifyLocal,
} from "./git";
import { Rejected } from "../issues/tracker";

function same(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}
export class Deliveries {
  private previews = new Map<
    string,
    { preview: Preview; serial: number; tree: string }
  >();
  constructor(private host: CodeHost) {}
  private async target(t: Task, head: string): Promise<Target> {
    if (t.base.name === "HEAD")
      throw Error(
        "Choose a published base branch for delivery. This task started from a detached commit.",
      );
    return {
      repository: await origin(t),
      branch: t.branch,
      base: t.base.name,
      start: t.base.sha,
      head,
    };
  }
  private async inspect(t: Task, head: string) {
    const target = await this.target(t, head);
    const remote = await this.host.inspect(target);
    const d = t.delivery!;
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
        "The remote task branch changed. Inspect it on the code host. No force push will be attempted.",
      );
    return { target, remote };
  }
  async act(
    t: Task,
    a: DeliveryAction,
    save: () => void,
    revise: () => void,
  ): Promise<Preview | undefined> {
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
          t.branch,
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
      if (step === "commit")
        Object.assign(preview, await commitPreview(t, head));
      else {
        const { target, remote } = await this.inspect(t, head);
        Object.assign(preview, remote);
        if (remote.remoteHead === head && step === "push") {
          d.pushed = head;
          d.destination = remote.destination;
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
      if (current.author !== p.author || current.patch !== p.patch)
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
      save();
      await this.host.push(target, t.folder);
      const after = await this.host.inspect(target);
      if (after.remoteHead !== head || !same(after.destination, d.destination))
        throw Error("Push not confirmed. Refresh to check the branch.");
      d.pushed = head;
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
