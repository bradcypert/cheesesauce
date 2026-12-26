import { randomUUID } from "node:crypto";
import type { Tasks } from "../tasks/service";
import { assigned, agentLabel, type Task } from "../tasks/types";
import type { PlanOffer } from "./types";

function preview(t: Task) {
  return {
    version: t.version,
    plan: t.plan,
    title: t.fix?.title ?? t.issue.title,
    base: t.base,
    project: t.scope.project.title ?? t.scope.project.name,
    model: t.executor ? agentLabel(assigned(t)) : t.model,
  };
}
export class PlanOffers {
  private pending?: { id: string; offer: PlanOffer };
  constructor(
    private tasks: Pick<Tasks, "list" | "handle">,
    private now = Date.now,
  ) {}
  send(id: string, version: number) {
    const t = this.tasks.list().find((t) => t.id === id);
    if (
      !t ||
      t.project?.targets.some((x) => x.restore) ||
      !version ||
      t.version !== version ||
      t.phase !== "draft" ||
      !t.plan.files.length ||
      t.approved
    )
      throw Error("Review the latest saved plan.");
    this.pending = {
      id,
      offer: {
        ...structuredClone(preview(t)),
        key: randomUUID(),
        expires: this.now() + 300000,
      },
    };
  }
  clear() {
    this.pending = undefined;
  }
  current() {
    if (!this.pending) return;
    const { id, offer } = this.pending;
    const t = this.tasks.list().find((t) => t.id === id);
    const { key, expires, ...original } = offer;
    if (
      expires <= this.now() ||
      !t ||
      t.phase !== "draft" ||
      t.approved ||
      JSON.stringify(preview(t)) !== JSON.stringify(original)
    ) {
      this.clear();
      return;
    }
    return offer;
  }
  async decide(key: string, approve: boolean) {
    const offer = this.current();
    if (!offer || offer.key !== key) return false;
    const id = this.pending!.id;
    this.clear();
    if (approve)
      await this.tasks.handle({
        type: "approve",
        queueIfBusy: false,
        id,
        version: offer.version,
        plan: offer.plan,
      });
    return true;
  }
}
