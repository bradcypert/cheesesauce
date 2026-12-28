import type { AgentRequest } from "./types";
export function issueContext(r: AgentRequest) {
  return {
    issues: r.issues.map(
      ({
        key,
        title,
        body,
        labels,
        assignees,
        state,
        statusName,
        author,
        comments,
        moreComments,
      }) => ({
        key,
        title,
        body,
        labels,
        assignees,
        state,
        statusName,
        moreComments,
        author,
        comments,
      }),
    ),
    comments: r.comments,
    previousSummary: r.previousSummary,
    excerpt: r.source?.excerpt,
    currentDraft: r.draft && { kind: r.draft.kind, fields: r.draft.fields },
    available: r.catalog,
  };
}
