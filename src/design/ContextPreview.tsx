import { snapshotHistory } from "../explore/history";
import { taskContext } from "../tasks/context";
import { useState, useEffect } from "react";
import { ScanEye } from "lucide-react";
import { Modal } from "./Controls";
import { AgentIdentity, AgentTimeline } from "./Agent";
import type { Attachment, Session } from "../shared";
import type { Task } from "../tasks/types";
import { agentLabel, assigned } from "../tasks/types";

export function ContextPreview({
  agent,
  description,
  entries,
}: {
  agent: string;
  description: string;
  entries: () => [string, string][];
}) {
  const [visible, show] = useState(false);
  return (
    <>
      <button
        type="button"
        className="context-preview"
        title="Preview agent context"
        aria-label="Preview agent context"
        aria-haspopup="dialog"
        onClick={() => show(true)}
      >
        <ScanEye />
        <span>Context</span>
      </button>
      {visible && (
        <Modal title="Agent context" close={() => show(false)}>
          <div className="i-scroll context-data">
            <AgentIdentity>{agent}</AgentIdentity>
            <p>{description}</p>
            {entries()
              .filter(([, value]) => !!value)
              .map(([name, value], n) => (
                <details key={n}>
                  <summary>{name}</summary>
                  <pre>{value}</pre>
                </details>
              ))}
          </div>
        </Modal>
      )}
    </>
  );
}
export function ChatContext({
  memory = [],
  session,
  files,
  message,
  agent,
}: {
  memory?: import("../memory/model").Guidance;
  session?: Session;
  files: Attachment[];
  message: string;
  agent: string;
}) {
  const repo = session?.context;
  return (
    <ContextPreview
      agent={agent}
      description={
        repo
          ? "The agent sees tracked file names and can request text from this snapshot, including the selected local edits. Only discussion from this snapshot is included."
          : "The agent gets your message and attached text files. An existing chat may resume its provider conversation. No checkout is shared."
      }
      entries={() => {
        const rows: [string, string][] = [["Message", message.trim()]];
        if (repo && session) {
          const history = snapshotHistory([
            ...session.messages.filter((m) => m.version === repo.version),
            { role: "user", text: message.trim() },
          ]).slice(0, -1);
          rows.push(
            [repo.name + " · " + repo.base.name, repo.base.sha],
            ["Selected local edits", repo.edits.join("\n")],
            [
              "Recent discussion",
              history.map((m) => m.role + " · " + m.text).join("\n\n"),
            ],
          );
        }
        if (memory.length)
          rows.push(["Project memory", JSON.stringify(memory, null, 2)]);
        for (const file of files) rows.push([file.name, file.text]);
        return rows;
      }}
    />
  );
}
export function PlanContext({
  memory = [],
  task,
  plan,
  message,
  agent,
}: {
  memory?: import("../memory/model").Guidance;
  task: Task;
  plan: Task["plan"];
  message: string;
  agent?: string;
}) {
  return (
    <ContextPreview
      agent={agent || agentLabel(assigned(task))}
      description="Planning is read-only. The agent sees the task, recent discussion, plan, available project checks and tracked file names. It can request relevant source text before proposing changes."
      entries={() => {
        const prompt = message.trim();
        const context = taskContext({
          ...task,
          plan,
          messages: prompt
            ? [...task.messages, { role: "user", text: prompt }]
            : task.messages,
        });
        const { issue, discussion } = context;
        return [
          ["Your message", prompt],
          ...(memory.length
            ? [
                ["Project memory", JSON.stringify(memory, null, 2)] as [
                  string,
                  string,
                ],
              ]
            : []),
          [
            task.issue.display,
            "findings" in issue
              ? [issue.title, JSON.stringify(issue.findings, null, 2)].join(
                  "\n",
                )
              : [issue.title, issue.body, issue.labels.join(", ")].join("\n"),
          ],
          ["Source revision", task.feature?.start ?? task.base.sha],
          [
            "Recent discussion",
            (prompt ? discussion.slice(0, -1) : discussion)
              .map((m) => m.role + " · " + m.text)
              .join("\n\n"),
          ],
          ["Current plan", context.plan.body],
          ["Files in scope", context.plan.files.join("\n")],
          ["Plan checks", context.plan.checks.join("\n")],
          ["Project checks", context.projectChecks?.join("\n") ?? ""],
          ...(context.externalReferences ?? []).map(
            ({ path, text }): [string, string] => [path, text],
          ),
        ];
      }}
    />
  );
}

// Keep progress only for this running turn. A reply replaces it on completion.
export function LiveChat({
  progress,
  name,
}: {
  progress?: string;
  name: string;
}) {
  const [events, record] = useState<string[]>([]);
  useEffect(() => {
    if (progress)
      record((list) =>
        list.at(-1) === progress ? list : [...list.slice(-15), progress],
      );
  }, [progress]);
  return (
    <div className="live-chat">
      <div role="status">
        <span className="agent-pulse" aria-hidden="true" />
        {progress || name + " is working…"}
      </div>
      {events.length > 1 && (
        <details className="ds-history">
          <summary>Earlier activity ({events.length - 1})</summary>
          <AgentTimeline events={events.slice(0, -1)} />
        </details>
      )}
    </div>
  );
}
