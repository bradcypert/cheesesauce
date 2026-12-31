export type Destination = {
  host: string;
  repository: string;
  repositoryId: string;
  account: string;
  visibility: string;
  base: string;
};
export function accountId(value: string) {
  return value.match(/ \((\d+)\)$/)?.[1] ?? value;
}
export type Pull = { number: number; url: string };
export type Commit = { sha: string; tree: string; message: string };
export type Signal = {
  id: string;
  kind: "check" | "review" | "comment";
  title: string;
  text: string;
  path?: string;
  line?: number;
};
export type Inbox = {
  head: string;
  items: Signal[];
  warnings?: string[];
  passed: number;
  running: number;
  skipped?: number;
  fetched: number;
};
export type Lifecycle = {
  stage: "open" | "draft" | "merged" | "closed";
  checked: number;
  head: string;
  mergedAt?: string;
  mergeSha?: string;
  mergedBy?: string;
  release?: { tag: string; publishedAt: string; prerelease: boolean };
  incomplete?: boolean;
  lastVerified?: { tag: string; checked: number };
};
export type PullFix = {
  key: import("../reading/types").PullKey;
  title: string;
  items: Signal[];
  fingerprints: string[];
};
export type CI = {
  head: string;
  checked: number;
  state: "waiting" | "running" | "failed" | "passed" | "unknown" | "moved";
  failed?: string[];
  review?: string;
  running?: number;
  passed?: number;
  unanswered?: number;
};
export type Delivery = {
  branch?: string;
  ci?: CI;
  lifecycle?: Lifecycle;
  commits: Commit[];
  destination?: Destination;
  pushed?: string;
  pull?: Pull;
  pendingCommit?: Commit;
  pendingPush?: string;
  mergeParent?: string;
  pendingDraft?: boolean;
  pendingReady?: string;
  selected?: Signal[];
  replies?: { item: Signal; text: string; revision: number }[];
};
export type Step = "commit" | "push" | "draft" | "feedback";
export type Preview = {
  token: string;
  step: Step;
  head: string;
  author?: string;
  mergeParent?: string;
  patch?: string;
  destination?: Destination;
  baseHead?: string;
  remoteHead?: string;
  existing?: Pull;
  inbox?: Inbox;
};
export type DeliveryAction = { id: string; tree: string; serial: number } & (
  | { type: "prepareDelivery" }
  | {
      type: "confirmDelivery";
      token: string;
      title: string;
      body: string;
      selection: string[];
    }
  | { type: "openPull" }
  | { type: "trackCI" }
  | { type: "trackPull" }
  | { type: "openRelease" }
);
export function nextStep(tree: string, d?: Delivery): Step {
  const last = d?.commits.at(-1);
  if (d?.mergeParent || !last || last.tree !== tree) return "commit";
  if (last.sha !== d?.pushed) return "push";
  return d.pull ? "feedback" : "draft";
}

// Only advance from a confirmed write on the exact reviewed revision. Preparing
// the next step will recheck the worktree and host and mint its own token.
export function deliveryReceipt(
  ref: Pick<DeliveryAction, "id" | "tree" | "serial">,
  preview: Preview,
  tasks: import("../tasks/types").Task[],
) {
  if (preview.step !== "commit" && preview.step !== "push") return;
  const task = tasks.find((t) => t.id === ref.id);
  const d = task?.delivery;
  const last = d?.commits.at(-1);
  if (
    !task ||
    task.review?.serial !== ref.serial ||
    task.review.accepted !== ref.tree ||
    task.revision?.tree !== ref.tree ||
    !d ||
    !last ||
    last.tree !== ref.tree ||
    d.pendingCommit ||
    d.pendingPush
  )
    return;
  const next = nextStep(ref.tree, d);
  if (preview.step === "commit" && next === "push" && last.sha !== preview.head)
    return "Committed locally · " + last.sha.slice(0, 10);
  if (preview.step === "push" && next === "draft" && last.sha === preview.head)
    return "Branch pushed · " + last.sha.slice(0, 10);
}
