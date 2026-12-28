import { Button, Modal, Note } from "../design/Controls";
import { AgentPicker, useAgentChoice } from "../tasks/AgentPicker";
import { line, type Project } from "../projects/model";
import { ProjectSelect } from "../projects/view";
import { useState } from "react";
import { ChevronDown, FolderOpen, GitBranch } from "lucide-react";
import { message } from "../issues/components";
import type { Repository, TaskBridge } from "../tasks/types";
type Act = TaskBridge["act"];
export function ImportReview({
  act,
  provider,
  account,
  model,
  close,
}: {
  act: Act;
  provider: string;
  account: string;
  model: string;
  close: () => void;
}) {
  const choice = useAgentChoice({ provider, account, model });
  const [project, select] = useState<Project>();
  const [repo, set] = useState<Repository>(),
    [index, pick] = useState(0),
    [text, write] = useState(""),
    [busy, wait] = useState(false),
    [error, warn] = useState("");
  async function run(open: boolean) {
    wait(true);
    warn("");
    try {
      if (open && repo) {
        await act({
          type: "import",
          project: project
            ? { id: project.id, version: project.version }
            : undefined,
          ticket: repo.ticket,
          provider,
          executor: choice.selected,
          model,
          base: repo.branches[index],
          checks: text
            .split("\n")
            .map((v) => v.trim())
            .filter(Boolean),
        });
        close();
      } else {
        const r = await act({ type: "choose" });
        if (r.repository) {
          if (project) {
            select(undefined);
            write("");
          }
          set(r.repository);
          pick(0);
        }
      }
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <Modal title="Review local changes" narrow close={busy ? undefined : close}>
      <div className="t-setup i-scroll">
        <p>
          Choose a trusted checkout. Cheesesauce copies the working files into a
          separate Git worktree for review. Your original folder and staging
          area stay intact.
        </p>
        <ProjectSelect
          preferCurrent
          disabled={busy}
          selected={repo?.root}
          use={(r, p) => {
            select(p);
            write(
              p.targets
                .filter((x) => x.enabled)
                .flatMap((x) => x.checks.map((c) => line(x.dir, c)))
                .join("\n"),
            );
            set(r);
            pick(0);
          }}
        />
        <button className="t-repo" disabled={busy} onClick={() => run(false)}>
          <FolderOpen />
          <span>{repo?.root ?? "Choose a local Git repository"}</span>
          <ChevronDown />
        </button>
        {repo && (
          <>
            <div className="i-line t-base">
              <GitBranch />
              Compare with
              <select
                aria-label="Compare with"
                value={index}
                onChange={(e) => pick(Number(e.target.value))}
              >
                {repo.branches.map((b, i) => (
                  <option key={b.name} value={i}>
                    {b.name}
                  </option>
                ))}
              </select>
              <code>{repo.branches[index].sha.slice(0, 9)}</code>
            </div>
            <textarea
              aria-label="Checks after feedback"
              value={text}
              onChange={(e) => write(e.target.value)}
              placeholder="Checks after feedback, one command per line"
              rows={3}
            />
            <p>
              Includes staged, unstaged and new non-ignored files. Review stays
              local until you ask the agent. Commands run only after you send
              feedback.
            </p>
          </>
        )}
        <AgentPicker value={choice} disabled={busy} />
        {error && <Note tone="danger">{error}</Note>}
      </div>
      <div className="i-line i-bottom">
        <button disabled={busy} onClick={close}>
          Cancel
        </button>
        <div className="spacer" />
        <Button
          disabled={!choice.ready || !repo || busy}
          onClick={() => run(true)}
        >
          Open review
        </Button>
      </div>
    </Modal>
  );
}
