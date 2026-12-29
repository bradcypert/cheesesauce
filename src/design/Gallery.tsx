import { FeatureFinish, Mascot } from "../art";
import { Skeleton } from "./Desktop";
import {
  phases,
  type Phase,
  type Landscape,
  landscapes,
} from "../workspace/scene";
import { useState } from "react";
import { ArrowRight, Check, GitPullRequest, Trash2 } from "lucide-react";
import {
  Button,
  Modal,
  Note,
  Progress,
  Status,
  Steps,
  StepTrack,
  type Tone,
} from "./Controls";
import { AgentComposer, AgentIdentity, AgentTimeline } from "./Agent";
import { Horizon } from "../workspace/Horizon";

const pages = [
  "Foundations",
  "Controls",
  "Feedback",
  "Workflow",
  "Agent",
  "States",
] as const;
const palette: [Tone, string, string][] = [
  ["attention", "Amber", "Selection and next action"],
  ["agent", "Lavender", "Agent activity"],
  ["success", "Mint", "Completed work"],
  ["info", "Sky", "Information"],
  ["danger", "Coral", "Failure or destructive action"],
  ["muted", "Slate", "Inactive or queued"],
];
function Foundations() {
  const [landscape, scene] = useState<Landscape>("Lake");
  const [phase, choose] = useState<Phase>("Dusk");
  return (
    <>
      <div className="ds-specimen">
        <div>
          <small>DM Sans · 28</small>
          <h2>Project overview</h2>
          <p>Pick up where you left off.</p>
          <code>feature/search · c2a87b9</code>
        </div>
        <Horizon phase={phase} landscape={landscape} />
      </div>
      <div
        className="ds-times"
        role="group"
        aria-label="Preview landscape and time of day"
      >
        <select
          aria-label="Landscape"
          value={landscape}
          onChange={(e) => scene(e.currentTarget.value as Landscape)}
        >
          {landscapes.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        {phases.map((p) => (
          <button key={p} aria-pressed={p === phase} onClick={() => choose(p)}>
            {p}
          </button>
        ))}
      </div>
      <div className="ds-swatches">
        {palette.map(([tone, name, meaning]) => (
          <div key={tone} data-tone={tone}>
            <i />
            <div>
              <strong>{name}</strong>
              <small>{meaning}</small>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
function Controls() {
  const [confirm, ask] = useState(false),
    [title, edit] = useState("Index project files"),
    [saved, save] = useState("");
  return (
    <>
      <h3>Task draft</h3>
      <label>
        Title
        <input
          aria-label="Example title"
          value={title}
          onChange={(e) => edit(e.target.value)}
        />
      </label>
      <div className="ds-line">
        <Button disabled={!title.trim()} onClick={() => save(title.trim())}>
          Save draft
        </Button>
        <Button
          kind="secondary"
          onClick={() => {
            edit("Index project files");
            save("");
          }}
        >
          Reset
        </Button>
        <Button kind="danger" disabled={!title} onClick={() => ask(true)}>
          <Trash2 />
          Discard draft
        </Button>
      </div>
      {saved && (
        <Note tone="success" clear={() => save("")}>
          Saved “{saved}” in this example.
        </Note>
      )}
      <h3>Unavailable actions</h3>
      <div className="ds-line">
        <Button busy>Saving…</Button>
        <Button disabled>Open draft PR</Button>
        <Button kind="quiet" disabled>
          Cancel
        </Button>
      </div>
      {confirm && (
        <Modal title="Discard example draft?" narrow close={() => ask(false)}>
          <div className="i-pad">
            <p>This clears the example title.</p>
            <div className="ds-line">
              <Button
                kind="danger"
                onClick={() => {
                  edit("");
                  save("");
                  ask(false);
                }}
              >
                Discard
              </Button>
              <Button kind="quiet" onClick={() => ask(false)}>
                Cancel
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
function Feedback() {
  const [failed, fail] = useState(true);
  return (
    <>
      <h3>Task activity</h3>
      <div className="ds-line">
        <Status tone="muted">Queued</Status>
        <Status busy tone="agent">
          Implementing
        </Status>
        <Status tone="attention">Awaiting review</Status>
        <Status tone="success">Merged</Status>
      </div>
      <h3>Notices</h3>
      <Note tone="info">
        Your changes are local. Review the diff before pushing.
      </Note>
      <Note>Two files changed since you reviewed this branch.</Note>
      {failed ? (
        <Note tone="danger">
          The test runner timed out.{" "}
          <Button kind="quiet" onClick={() => fail(false)}>
            Retry example
          </Button>
        </Note>
      ) : (
        <Note tone="success" clear={() => fail(true)}>
          All 12 checks passed.
        </Note>
      )}
    </>
  );
}
function Workflow() {
  const [selected, select] = useState("0"),
    [count, set] = useState(0);
  const steps = [
    "Index project files",
    "Search by title",
    "Add keyboard navigation",
  ].map((title, i) => ({
    key: String(i),
    title,
    done: i < count,
    status:
      i < count ? "Accepted" : i === count ? "Ready for review" : "Waiting",
  }));
  const step = steps[Number(selected)];
  return (
    <>
      <Steps
        labels={["Plan", "Review tasks", "Deliver"]}
        current={count === steps.length ? 2 : 1}
      />
      <h3>
        {count} of {steps.length} accepted
      </h3>
      <StepTrack steps={steps} selected={selected} select={select} />
      <div className="ds-line">
        <strong>{step.title}</strong>
        <Status
          tone={
            step.done
              ? "success"
              : Number(selected) === count
                ? "attention"
                : "muted"
          }
        >
          {step.status}
        </Status>
      </div>
      <Progress label="Accepted tasks" total={steps.length} value={count} />
      <div className="ds-line">
        <Button
          disabled={Number(selected) !== count}
          onClick={() => {
            set(count + 1);
            select(String(Math.min(count + 1, steps.length - 1)));
          }}
        >
          <Check />
          Accept task
        </Button>
        <Button
          kind="quiet"
          onClick={() => {
            select("0");
            set(0);
          }}
        >
          Reset
        </Button>
        {count === steps.length && (
          <Status tone="success">
            <GitPullRequest />
            Ready for delivery
          </Status>
        )}
      </div>
    </>
  );
}
function Agent() {
  const [text, change] = useState(""),
    [sent, send] = useState("");
  return (
    <>
      <h3>
        <AgentIdentity>Example agent</AgentIdentity>
      </h3>
      <p>
        Try the composer with a local echo. Enter sends and Shift + Enter adds a
        line.
      </p>
      {sent ? (
        <div className="ds-echo" role="status">
          {sent}
        </div>
      ) : (
        <div className="ds-line">
          <Button
            kind="secondary"
            onClick={() => change("How does project search work?")}
          >
            Ask about search <ArrowRight />
          </Button>
        </div>
      )}
      <details className="ds-history">
        <summary>Example activity</summary>
        <AgentTimeline
          events={[
            "Read the search index",
            "Compared two matching files",
            "Prepared a response",
          ]}
        />
      </details>
      <AgentComposer
        label="Example message"
        sendLabel="Send example"
        value={text}
        change={change}
        placeholder="Ask a question…"
        send={(value) => {
          send(value);
          change("");
        }}
      />
    </>
  );
}
function States() {
  return (
    <>
      <h3>Project memory</h3>
      <Note tone="success">Updated testing convention · Revision 2</Note>
      <Note tone="info">Excluded from this request · tests/*-flow.mjs</Note>
      <Note tone="attention">Similar guidance held for review.</Note>
      <Note>
        Source unavailable. The saved revision is still on this device.
      </Note>
      <h3>Loading</h3>
      <Skeleton label="Checking for review requests…" />
      <h3>Empty inbox</h3>
      <div className="gallery-empty">
        <Mascot mood="empty" />
        You’re all caught up.
      </div>
      <FeatureFinish />
      <Note>Offline. Showing the last known checks.</Note>
      <Note tone="info">Private draft. Only visible on this desktop.</Note>
    </>
  );
}
const examples = { Foundations, Controls, Feedback, Workflow, Agent, States };
export function Gallery({ close }: { close: () => void }) {
  const [page, show] = useState<(typeof pages)[number]>("Foundations");
  const Example = examples[page];
  return (
    <Modal
      narrow
      className="ds-gallery"
      close={close}
      title="Component gallery"
    >
      <nav aria-label="Examples">
        {pages.map((p) => (
          <button key={p} aria-pressed={p === page} onClick={() => show(p)}>
            {p}
          </button>
        ))}
      </nav>
      <div className="ds-demo" key={page}>
        <Example />
      </div>
      <div className="ds-foot">
        Local examples only · Changes reset when you leave each example.
      </div>
    </Modal>
  );
}
