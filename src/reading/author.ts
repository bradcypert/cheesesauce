import type { PullData, ReviewThread } from "./types";

export function threadLine(pull: PullData, t: ReviewThread) {
  if (t.outdated || !t.line) return;
  const file = pull.files.findIndex((f) => !f.note && f.path === t.path);
  if (file < 0) return;
  const row = pull.files[file].rows.findIndex((r) => r[t.side] === t.line);
  if (row < 0) return;
  return { file, row, text: pull.files[file].rows[row].text };
}
export function replyEvidence(
  pull: PullData,
  t: ReviewThread,
  guidance: string,
  includeLine: boolean,
) {
  return {
    head: pull.head,
    path: t.path,
    line: t.line,
    side: t.side,
    outdated: t.outdated,
    source: includeLine ? threadLine(pull, t)?.text : undefined,
    comments: t.comments.map((c) => ({
      author: c.author,
      mine: c.mine,
      text: c.body,
    })),
    guidance,
  };
}
export function threadState(t: ReviewThread) {
  return t.resolved
    ? "Resolved"
    : t.comments.at(-1)?.mine
      ? "Waiting for reviewer"
      : "Unanswered";
}
export const replyKey = (id: string) => "reply:" + id;
