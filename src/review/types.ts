import type { Anchor, Point } from "./diff";
import type { Check, Revision, Assignment } from "../tasks/types";
export type Thread = {
  citation?: import("../memory/model").Citation;
  id: string;
  anchor: Anchor;
  text: string;
  author: "you" | "reviewer";
  reviewer?: Assignment;
  resolved: boolean;
  replies: { revision: number; author: "you" | "agent"; text: string }[];
  sent: number[];
};
export type Round = {
  base?: string;
  priorPlan?: Pick<import("../tasks/types").Task, "plan" | "messages">;
  revision: Revision;
  checks: Check[];
  summary?: string;
  error?: string;
  changed?: boolean;
};
export type ReviewState = {
  history: Round[];
  threads: Thread[];
  pending?: string[];
  accepted?: string;
  analysis?: string;
  analyses?: {
    revision: number;
    tree: string;
    reviewer: Assignment;
    summary: string;
  }[];
  reviewing?: boolean;
  serial: number;
};
export type ReviewAction = {
  memory?: import("../memory/model").Selection;
  id: string;
  tree: string;
  serial: number;
} & (
  | { type: "comment"; point: Point; text: string }
  | { type: "reply" | "editComment"; thread: string; text: string }
  | { type: "resolve"; thread: string; resolved: boolean }
  | { type: "discard"; thread: string }
  | { type: "revise"; threads: string[] }
  | { type: "accept" }
  | { type: "previewReview"; reviewer: Assignment }
  | { type: "analyze"; reviewer?: Assignment; preview?: string }
);
export const emptyReview = (): ReviewState => ({
  history: [],
  threads: [],
  serial: 0,
});
type Strip<T> = T extends ReviewAction
  ? Omit<T, "tree" | "serial" | "id">
  : never;
export type Action = Strip<ReviewAction>;
