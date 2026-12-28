import { Button } from "../design/Controls";
import { useState } from "react";
import { Search, Plus, Sparkles } from "lucide-react";
import type { Candidate, Result, Request } from "./model";
import type { Issue } from "../issues/types";
export function Discovery({
  list,
  project,
  count,
  stale,
  run,
  clear,
}: {
  list: Result;
  project: string;
  count: number;
  stale: boolean;
  run: (r: Request) => void;
  clear: () => void;
}) {
  const [query, search] = useState("");
  const candidates = list.candidates;
  const add = (i: Issue) =>
    run({ type: "add", items: [{ id: i.id, key: i.key }] });
  function suggestion(x: Candidate) {
    return (
      <div className="bl-item" key={x.issue.id}>
        <div className="i-line">
          <strong>
            {x.issue.display} · {x.issue.title}
          </strong>
          <div className="spacer" />
          <button onClick={() => add(x.issue)}>
            <Plus />
            Include
          </button>
        </div>
        {x.reason && (
          <p>
            Related to {x.related} · {x.reason}
          </p>
        )}
        <details>
          <summary>Inspect issue</summary>
          <p>{x.issue.body || "No description"}</p>
        </details>
      </div>
    );
  }
  return (
    <>
      <h2>Find related issues</h2>
      <p>
        Search open issues in {project}. Leave the search blank for recent
        issues.
      </p>
      <form
        className="i-line"
        onSubmit={(e) => {
          e.preventDefault();
          void run({ type: "search", text: query });
        }}
      >
        <input
          aria-label="Backlog search"
          placeholder="Search by title, keyword or key"
          value={query}
          onChange={(e) => {
            search(e.target.value);
            clear();
          }}
        />
        <Button>
          <Search />
          Search
        </Button>
      </form>
      {candidates && (
        <>
          {list.partial && (
            <p className="bl-warn">
              Partial results. Narrow the search to see other matches.
            </p>
          )}
          {list.ticket && !!candidates.length && (
            <div className="bl-questions">
              <p>
                Share your goal and the keys and titles of the {count} selected
                and {candidates.length} candidate issues with the agent.
                Descriptions and comments stay out.
              </p>
              <Button
                kind="agent"
                disabled={!count || stale}
                onClick={() =>
                  run({
                    type: "discover",
                    ticket: list.ticket!,
                  })
                }
              >
                <Sparkles />
                Suggest related issues
              </Button>
            </div>
          )}
          {!candidates.length && <p>No matching issues. Try another search.</p>}
          {candidates.map(suggestion)}
        </>
      )}
    </>
  );
}
