import type { FileDiff } from "../review/diff";
import type { Audience } from "../workspace/model";

export type PullKey = {
  host: string;
  account: string;
  repository: string;
  repositoryId: string;
  number: number;
};
export type Source =
  | { kind: "pull"; ticket: string }
  | { kind: "local"; task: string; head: string; base: string };
export type Side = "old" | "next";
export type Position = {
  path: string;
  line: number;
  column: number;
  side: Side;
};
export type Hit = Position & {
  text: string;
  kind: "Definition" | "Reference" | "Implementation" | "Caller" | "Text match";
};
export type Inspection = {
  hits: Hit[];
  hover?: string;
  warning?: string;
  server?: string;
};
export type AuthorCheck = {
  id?: string;
  name: string;
  status: string;
  failed: boolean;
  pending: boolean;
  required?: boolean;
  details?: string;
  job?: string;
};
export type ThreadComment = {
  id: string;
  author: string;
  mine: boolean;
  body: string;
  updated: string;
};
export type ReviewThread = {
  id: string;
  path: string;
  line?: number;
  side: Side;
  resolved: boolean;
  outdated: boolean;
  incomplete: boolean;
  comments: ThreadComment[];
};
export type AuthorSummary = {
  pendingReply?: boolean;
  draft: boolean;
  blockers: string[];
  review?: string;
  failed: string[];
  running: number;
  unanswered: number;
  waiting: number;
  warnings: string[];
};
export type AuthorDetails = {
  incompleteChecks?: boolean;
  login: string;
  summary: AuthorSummary;
  threads: ReviewThread[];
  checks: AuthorCheck[];
};
export type AuthorFocus = "Checks" | "Threads" | "Overview";
export type AuthorTarget = AuthorFocus | "Waiting";
export type ReplyPreview = {
  token: string;
  body: string;
  login: string;
  thread: string;
  head: string;
};
export type ReplyAttempt = { thread: string; head: string; login: string };
export type AuthorRequest = (
  | { type: "previewReply"; thread: string; body: string }
  | { type: "sendReply"; token: string }
  | { type: "recoverReply" }
  | {
      type: "suggestReply";
      thread: string;
      model: string;
      guidance: string;
      includeLine: boolean;
    }
  | { type: "stopReply" }
  | { type: "failedLog"; job: string }
) & { source: Source };
export type FixSelection = {
  checks: number[];
  logs: number[];
  threads: string[];
};
export type FixPreview = {
  executor?: import("../tasks/types").Assignment;
  token: string;
  root: string;
  linked?: string;
  title: string;
  model: string;
  items: import("../delivery/types").Signal[];
};
export type FixRequest = (
  | {
      type: "previewFix";
      executor?: import("../tasks/types").Assignment;
      selection: FixSelection;
      checkout?: string;
      model: string;
    }
  | { type: "startFix"; token: string }
) & { source: Source };
export type PullData = {
  headRepositoryId?: string;
  mine?: boolean;
  authorDetails?: AuthorDetails;
  key: PullKey;
  title: string;
  author: string;
  body: string;
  head: string;
  base: string;
  mergeBase: string;
  branch: string;
  target: string;
  files: FileDiff[];
  warnings: string[];
  discussion: { author: string; text: string; path?: string; line?: number }[];
  checks: { name: string; status: string }[];
};
export type Launch = {
  fixComparison?: { from: string; published: boolean; threads: string[] };
  linkedFix?: string;
  publication?: PublicationState;
  pendingReply?: ReplyAttempt;
  source: Source;
  pull: PullData;
  memory: Record<string, string>;
};
export type NavigationPreview = {
  language: string;
  server: string;
  paths: string[];
  limited: boolean;
  side: Side;
  token: string;
  remote: boolean;
};
export type ReviewExcerpt = {
  path: string;
  side: Side;
  start: number;
  end: number;
};
export type Inquiry = {
  memory?: import("../memory/model").Selection;
  question: string;
  model: string;
  point?: import("../review/diff").Point;
  excerpts: ReviewExcerpt[];
  discussion: boolean;
  checks: boolean;
  localOutput?: string;
};
export type ReviewLine = Pick<Position, "line" | "path" | "side"> & {
  text: string;
  point?: import("../review/diff").Point;
};
export type Evidence = {
  projectMemory?: import("../memory/model").Guidance;
  question: string;
  head: string;
  mergeBase: string;
  warnings: string[];
  evidence: (Omit<ReviewLine, "point"> & { id: number; change: string })[];
  discussion?: { description: string; comments: PullData["discussion"] };
  githubChecks?: PullData["checks"];
  localOutput?: string;
};
export type Investigation = {
  version: string;
  question: string;
  answer: string;
  head: string;
  model: string;
  findings: {
    text: string;
    line?: ReviewLine;
    citation?: import("../memory/model").Citation;
  }[];
  coverage: string[];
  warnings: string[];
};
export type CheckReport = {
  head: string;
  checks: import("../tasks/types").Check[];
  files: number;
  limited: boolean;
  at: number;
};
export type WorkPlan = { token: string; head: string; warnings: string[] } & (
  | { kind: "ask"; model: string; payload: Evidence; coverage: string[] }
  | { kind: "checks"; commands: string[]; paths: string[]; available: string[] }
);
export type WorkRequest = (
  | { type: "prepareQuestion"; input: Inquiry }
  | { type: "prepareChecks"; commands: string[]; paths?: string[] }
  | { type: "confirmWork"; token: string }
  | { type: "stopWork" }
) & { source: Source };
export type Request =
  | FixRequest
  | AuthorRequest
  | { type: "resolvePull"; url: string }
  | PublishRequest
  | WorkRequest
  | { type: "open"; key: PullKey }
  | { type: "save"; source: Source; key: string; value: string | null }
  | { type: "close" | "verify"; source: Source }
  | { type: "read"; source: Source; side: Side; path: string }
  | { type: "preview" | "lookup"; source: Source; position: Position }
  | { type: "enable"; source: Source; token: string }
  | { type: "cancel"; source: Source };
export type Response = {
  fix?: FixPreview;
  taskId?: string;
  resolvedKey?: PullKey;
  suggestion?: string;
  replyPreview?: ReplyPreview;
  pendingReply?: ReplyAttempt;
  replied?: boolean;
  submission?: SubmissionPreview;
  publication?: PublicationState;
  link?: string;
  plan?: WorkPlan;
  result?: Investigation;
  report?: CheckReport;
  launch?: Launch;
  text?: string;
  preview?: NavigationPreview;
  inspection?: Inspection;
  warning?: string;
};
export type ReadingBridge = (
  owner: Audience,
  request: Request,
) => Promise<Response>;

export type ReviewDraft = {
  id: string;
  version: string;
  point: import("../review/diff").Anchor;
  text: string;
  private: boolean;
  original?: { version: string; point: import("../review/diff").Anchor };
};
export type Verdict = "comment" | "approve" | "changes";
export const verdicts = {
  comment: "Comment",
  approve: "Approve",
  changes: "Request changes",
} as const;
export type Outgoing = {
  head: string;
  verdict: Verdict;
  summary: string;
  comments: { id: string; text: string; point: ReviewDraft["point"] }[];
};
export type SubmissionPreview = Outgoing & { login: string; token: string };
export const outcomes = {
  comment: "Commented",
  approve: "Approved",
  changes: "Changes requested",
} as const;
export type Receipt = {
  feedback?: Pick<Outgoing, "summary" | "comments">;
  id: number;
  head: string;
  verdict: Verdict;
  login: string;
  url: string;
  at: number;
};
export type PublicationState = {
  pending?: { head: string; verdict: Verdict; login: string };
  receipt?: Receipt;
  baseline?: { head: string; base: string };
  changed?: boolean;
};
export type PublishRequest = (
  | { type: "previewReview"; verdict: Verdict; summary: string; ids: string[] }
  | { type: "submitReview"; token: string }
  | { type: "cancelReview" | "recoverReview" | "markReviewed" | "sinceReview" }
  | { type: "visitReview"; receipt: boolean }
) & { source: Source };
