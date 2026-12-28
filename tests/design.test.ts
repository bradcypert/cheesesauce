import { snapshotHistory } from "../src/explore/history";
import { boundedSize } from "../src/design/Resize";
import { Mascot } from "../src/art";
import test from "node:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import {
  phaseAt,
  projectMark,
  landscapeFor,
  landscapes,
} from "../src/workspace/scene";
import { Horizon } from "../src/workspace/Horizon";
import {
  Button,
  Progress,
  Status,
  Note,
  StepTrack,
} from "../src/design/Controls";
import { AgentComposer, AgentTimeline } from "../src/design/Agent";

test("local scene follows the clock and coexists with a gallery preview", () => {
  assert.deepEqual([0, 4, 5, 8, 9, 16, 17, 20, 21, 23].map(phaseAt), [
    "Night",
    "Night",
    "Dawn",
    "Dawn",
    "Day",
    "Day",
    "Dusk",
    "Dusk",
    "Night",
    "Night",
  ]);
  const html = render(
    h(
      "div",
      null,
      h(Horizon, { phase: "Night" }),
      h(Horizon, { phase: "Dawn" }),
    ),
  );
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, 8);
  assert.equal(new Set(ids).size, 8);
  for (const [, id] of html.matchAll(/(?:href="|url\()#([^")]+)/g))
    assert.ok(ids.includes(id));
  assert.deepEqual(projectMark("a"), projectMark("a"));
  assert.notDeepEqual(projectMark("a"), projectMark("b"));
});
test("selected, completed and in flight are independent states", () => {
  const html = render(
    h(StepTrack, {
      steps: [
        { key: "a", title: "Write", status: "Accepted", done: true },
        { key: "b", title: "Read", status: "Ready", done: false },
      ],
      selected: "b",
      select: () => {},
    }),
  );
  assert.match(html, /aria-current="step" data-done="false"/);
  assert.equal(html.match(/data-done="true"/g)?.length, 1);
  assert.match(
    render(h(Progress, { value: 4, total: 0, label: "Changes read" })),
    /value="0"/,
  );
  assert.match(
    render(h(Button, { busy: true, children: "Saving" })),
    /disabled="" aria-busy="true"/,
  );
  assert.match(
    render(h(Status, { tone: "attention", children: "Awaiting review" })),
    /Awaiting review/,
  );
  assert.match(
    render(h(Note, { tone: "danger", children: "Failed" })),
    /role="alert"/,
  );
  assert.match(
    render(h(Note, { tone: "info", children: "Saved" })),
    /role="status"/,
  );
});
test("activity text cannot turn arbitrary events into successful checks", () => {
  const html = render(
    h(AgentTimeline, { events: ["Tests failed", "<script>"], running: true }),
  );
  assert.match(html, /Tests failed/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /Working…/);
  assert.doesNotMatch(html, /lucide-check|success/);
});
test("agent composer disables blank sends and replaces send when disconnected", () => {
  const props = {
    label: "Question",
    sendLabel: "Submit",
    value: "  ",
    change: () => {},
    send: () => {},
    placeholder: "Type",
  };
  assert.match(render(h(AgentComposer, props)), /disabled=""/);
  assert.doesNotMatch(
    render(h(AgentComposer, { ...props, value: "Ready" })),
    /disabled=""/,
  );
  assert.doesNotMatch(
    render(h(AgentComposer, { ...props, alternative: "Connect" })),
    /type="submit"/,
  );
});

test("pane widths stay in bounds for pointer and keyboard resizing", () => {
  assert.equal(boundedSize(128, 200, 400), 200);
  assert.equal(boundedSize(451, 200, 400), 400);
  assert.equal(boundedSize(238.7, 200, 400), 239);
});
test("project scenes stay consistent across the day and mascot patterns are independent", () => {
  assert.equal(landscapeFor(), "Lake");
  assert.deepEqual(
    new Set(["a", "b", "c", "d"].map(landscapeFor)),
    new Set(landscapes),
  );
  for (const phase of ["Dawn", "Night"] as const) {
    assert.ok(
      render(h(Horizon, { project: "orbit", phase })).includes(
        'data-landscape="' + landscapeFor("orbit") + '"',
      ),
    );
  }
  const html = render(
    h(
      "div",
      null,
      h(Mascot, { mood: "empty" }),
      h(Mascot, { mood: "complete" }),
    ),
  );
  const ids = [...html.matchAll(/pattern id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, 2);
  for (const id of ids) assert.ok(html.includes("url(#" + id + ")"));
});

test("repository context keeps the current prompt, excludes notices and bounds earlier messages", () => {
  const history = snapshotHistory([
    ...Array.from({ length: 13 }, (_, n) => ({
      role: "assistant" as const,
      text: "x".repeat(6500) + String(n),
    })),
    { role: "notice", text: "not shared" },
    { role: "user", text: "y".repeat(7000) },
  ]);
  assert.equal(history.length, 12);
  assert.equal(history[0].text.at(-1), "2");
  assert.equal(history[0].text.length, 6000);
  assert.equal(history.at(-1)?.text.length, 7000);
  assert.ok(history.every((m) => m.role !== "notice"));
});
