import type { Issue, Comment, Scope } from "../issues/types";
import type { Owner } from "../explore/types";
import type { Repository } from "../tasks/types";
import { validateBreakdown, type Breakdown } from "../features/model";

export type Reference = Pick<Issue, "key" | "id">;
export type Source = { issue: Issue; comments: Comment[] };
export type Candidate = { issue: Issue; reason?: string; related?: string };
export type Coverage = {
  id: string;
  kind: "full" | "partial" | "context" | "deferred" | "review";
  steps: string[];
  excerpt: string;
  note: string;
};
export type Proposal = {
  plan: Breakdown;
  coverage: Coverage[];
  questions: string[];
};
export type Draft = {
  id: string;
  revision: number;
  sources: Source[];
  goal: string;
  proposal?: Proposal;
  next?: Proposal;
};
export type Changes = Pick<Draft, "goal" | "proposal">;
export type Request =
  | { type: "index"; issue?: string }
  | { type: "open" }
  | { type: "omitMissing"; positions: number[] }
  | { type: "add"; items: Reference[] }
  | { type: "remove"; id: string }
  | { type: "acceptSource"; id: string; before: Issue }
  | { type: "comments"; id: string; selected?: Comment[] }
  | { type: "search"; text: string }
  | { type: "discover"; ticket: string }
  | { type: "edit"; changes: Changes }
  | { type: "plan" | "apply" | "reject" | "discard" }
  | { type: "choose"; project?: { id: string; version: number } }
  | {
      type: "save";
      ticket: string;
      branch: string;
      sha: string;
      acknowledge: boolean;
    };
export type Result = {
  created?: boolean;
  missing?: Pick<Draft, "id" | "revision"> & { positions: number[] };
  revision?: number;
  draft?: Draft;
  count?: number;
  features?: string[];
  changed?: Issue[];
  comments?: Comment[];
  candidates?: Candidate[];
  partial?: boolean;
  ticket?: string;
  repo?: Repository;
  compatible?: string[];
  saved?: string;
};
export type Bridge = (
  owner: Owner,
  scope: Scope,
  req: Request,
  ref?: Pick<Draft, "id" | "revision">,
) => Promise<Result>;
export function inputs(sources: Source[]) {
  return sources.map(({ issue, comments }) => ({
    id: issue.id,
    key: issue.display,
    title: issue.title,
    body: issue.body,
    state: issue.statusName ?? issue.state,
    comments,
  }));
}
export function discoveryInput(
  sources: Source[],
  candidates: Issue[],
  goal: string,
) {
  const titles = (i: Issue) => ({ id: i.id, key: i.display, title: i.title });
  return {
    goal,
    selected: sources.map((s) => titles(s.issue)),
    candidates: candidates.map(titles),
  };
}
export function sourceText(s: Source) {
  return [s.issue.title, s.issue.body, ...s.comments.map((c) => c.text)];
}
export const outline = (p: Breakdown, keys: string[]) =>
  JSON.stringify([
    p.outcome,
    keys.map((key) => {
      const s = p.steps.find((x) => x.key === key);
      return (
        s && [
          s.key,
          s.title,
          s.goal,
          s.criteria,
          s.needs,
          s.existing ?? null,
          ...(s.project ? [s.project] : []),
        ]
      );
    }),
  ]);
export function reconcile(p: Proposal, plan: Breakdown): Proposal {
  const live = new Set(plan.steps.map((s) => s.key));
  return {
    ...p,
    plan,
    coverage: p.coverage.map((c) =>
      c.steps.every((k) => live.has(k))
        ? c
        : { ...c, kind: "review", steps: c.steps.filter((k) => live.has(k)) },
    ),
  };
}
export function validateCoverage(
  c: Coverage,
  source: Source,
  plan: Breakdown,
  final = true,
) {
  if (
    !c ||
    c.id !== source.issue.id ||
    !["full", "partial", "context", "deferred", "review"].includes(c.kind) ||
    !Array.isArray(c.steps) ||
    new Set(c.steps).size !== c.steps.length ||
    c.steps.some((k) => !plan.steps.some((s) => s.key === k))
  )
    throw Error("Check issue references and mapped tasks.");
  if (
    typeof c.excerpt !== "string" ||
    c.excerpt.length > 2000 ||
    (final &&
      (!c.excerpt.trim() ||
        !sourceText(source).some((t) => t.includes(c.excerpt))))
  )
    throw Error(
      "Choose an exact source excerpt for " + source.issue.display + ".",
    );
  if (typeof c.note !== "string" || c.note.length > 2000)
    throw Error("Check the coverage notes.");
  if (
    final &&
    (c.kind === "review" ||
      ["full", "partial"].includes(c.kind) !== !!c.steps.length)
  )
    throw Error(
      "Decide how to cover " + source.issue.display + " before saving.",
    );
  return {
    id: c.id,
    kind: c.kind,
    steps: c.steps,
    excerpt: c.excerpt,
    note: c.note,
  };
}
export function validateProposal(
  p: Proposal,
  sources: Source[],
  agent = false,
  final = true,
): Proposal {
  if (
    !p?.plan?.steps ||
    !Array.isArray(p.coverage) ||
    p.coverage.length !== sources.length ||
    !Array.isArray(p.questions) ||
    p.questions.length > 20 ||
    p.questions.some(
      (x) => typeof x !== "string" || !x.trim() || x.length > 2000,
    )
  )
    throw Error(
      "Return a breakdown and a coverage decision for each selected issue.",
    );
  const plan = validateBreakdown(p.plan);
  if (agent && plan.projects)
    throw Error("Only you can attach saved projects.");
  if (agent && plan.steps.some((s) => s.existing))
    throw Error("Only you can attach existing tasks.");
  return {
    plan,
    coverage: sources.map((s) =>
      validateCoverage(
        p.coverage.find((c) => c.id === s.issue.id)!,
        s,
        plan,
        final,
      ),
    ),
    questions: p.questions,
  };
}
