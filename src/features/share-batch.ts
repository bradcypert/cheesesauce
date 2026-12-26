import { validate } from "../issues/agent";
import { fieldDiff } from "../issues/types";
import {
  append,
  checklistRow,
  description as publicDescription,
  mapped,
  parentKey,
  type Action,
  type Choice,
  type RecordData,
  type Suggestion,
} from "./share-model";

// Materialize the user's selection against one verified read. Each description
// is written at most once, even when multiple rows or links were selected.
export function batch(
  d: RecordData,
  suggestions: Suggestion[],
  choices: Choice[],
) {
  if (
    !choices.length ||
    new Set(choices.map((c) => c.id)).size !== choices.length
  )
    throw Error("Choose distinct updates.");
  const actions: Action[] = [];
  const link = (key: string) => d.links.find((l) => l.key === key)!;
  const selected = choices
    .map((c) => {
      const s = suggestions.find((s) => s.id === c.id);
      if (!s || s.kind === "notice" || s.kind === "coverage")
        throw Error("The proposals changed. Refresh and review them again.");
      return { s, c };
    })
    .sort((a, b) => Number(b.s.kind === "copy") - Number(a.s.kind === "copy"));
  for (const { s, c } of selected) {
    const l = link(s.target),
      i = l.issue;
    const native = c.native && (s.kind === "parent" || s.kind === "blocked");
    let a = !native
      ? actions.find((x) => x.key === s.target && !x.relation)
      : undefined;
    if (!a) {
      a = {
        key: s.target,
        label: i.display,
        before: i,
        fields: {},
        reasons: [],
        done: [],
      };
      actions.push(a);
    }
    const fields = a.fields,
      body = fields.body ?? i.body;
    a.reasons.push(s.reason);
    if (native && (s.kind === "parent" || s.kind === "blocked")) {
      if (!s.native) throw Error("Use a text reference for this relationship.");
      a.relation = { kind: s.kind, target: link(s.other!).issue };
      a.done.push(s.id);
    } else if (s.kind === "start" || s.kind === "close") {
      a.workflow = s.workflow;
      if (s.kind === "close") fields.state = "closed";
    } else if (s.kind === "copy") {
      a.updatesCopy = true;
      const title = c.issueTitle ?? s.issueTitle!;
      const description = c.body ?? s.body!;
      if (i.title !== title) fields.title = title;
      if (d.plan.format === "checklist") {
        const original = publicDescription(body, d.plan.format);
        if (
          original === body ||
          d.plan.rows.some((r) => original.includes("`cs-" + r.marker + "`"))
        )
          throw Error("Review the changed Tasks section in the tracker.");
        fields.body =
          original === ""
            ? append(description, body)
            : description + body.slice(original.length);
      } else {
        fields.body = description;
        for (const ref of l.references ?? [])
          if (body.includes(ref) && !fields.body.includes(ref))
            fields.body = append(fields.body, ref);
      }
    } else if (s.kind === "check" || s.kind === "repair") {
      const r = d.plan.rows.find((x) => x.key === s.key)!;
      if (s.kind === "repair") {
        const line = c.body;
        if (line === "restore" && !body.includes("`cs-" + r.marker + "`")) {
          fields.body = append(body, checklistRow(r));
          continue;
        }
        if (
          !line ||
          !/^\s*[-*] \[[ xX]\] .+/.test(line) ||
          /[\r\n]/.test(line) ||
          body.split(/\r?\n/).filter((x) => x === line).length !== 1 ||
          d.plan.rows.some(
            (x) => x !== r && line.includes("`cs-" + x.marker + "`"),
          )
        )
          throw Error("Pick one unique, unmatched checklist row.");
        const checked = /^\s*[-*] \[[xX]\]/.test(line);
        const replacement = checklistRow(r).replace(
          "[ ]",
          checked ? "[x]" : "[ ]",
        );
        fields.body = body
          .split(/(\r?\n)/)
          .map((part) => (part === line ? replacement : part))
          .join("");
        if (!mapped(fields.body, r))
          throw Error(
            "Duplicate row markers. Resolve these in the tracker first.",
          );
      } else {
        const row = mapped(body, r);
        if (!row || row.checked)
          throw Error("The checklist changed. Review it again.");
        fields.body = body.replace(row.line, () =>
          row.line.replace("[ ]", "[x]"),
        );
      }
    } else {
      const text = c.body ?? s.body;
      if (!text?.trim()) throw Error("Enter the reference text.");
      if (s.other) (a.targets ??= []).push(link(s.other).issue);
      (a.references ??= []).push(text);
      fields.body = append(body, text);
      a.done.push(s.id);
    }
  }
  for (const a of actions) {
    a.fields = fieldDiff(a.before!, a.fields);
    if (!a.relation && (!a.workflow || Object.keys(a.fields).length))
      validate({ kind: "update", before: a.before, fields: a.fields });
    if (
      a.relation &&
      actions.some(
        (b) =>
          b !== a &&
          !b.relation &&
          (b.key === a.key || b.before?.id === a.relation!.target.id),
      )
    )
      throw Error(
        "Apply description and status changes before adding native relationships to the same issues.",
      );
  }
  return actions.sort(
    (a, b) => Number(a.key === parentKey) - Number(b.key === parentKey),
  );
}
