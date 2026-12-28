import { useRowMenu, Skeleton } from "../design/Desktop";
import { Button } from "../design/Controls";
import {
  UserRound,
  Check,
  ClipboardList,
  MessageSquare,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { actionLabel, IssueIcon, Labels, shortTime } from "./components";
import type { Draft, Issue, Page, Query } from "./types";

export const ready = (d: Draft) =>
  d.status === "draft" || d.status === "failed";
export const title = (d: Draft) =>
  d.fields.title ?? d.before?.title ?? d.result?.display;
function Checkbox({
  label,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
}) {
  return (
    <input
      type="checkbox"
      disabled={disabled}
      aria-label={label}
      checked={checked}
      onChange={onChange}
    />
  );
}

type InboxProps = {
  query: Query;
  setQuery: (q: Query) => void;
  working: boolean;
  locked: boolean;
  loading: boolean;
  refreshNow: () => void;
  page: Page<Issue>;
  issue?: Issue;
  inspect: (id: string) => void;
  picked: string[];
  pick: (ids: string[]) => void;
  changePick: (id: string) => void;
  more: () => void;
};
export function InboxList({
  query,
  setQuery,
  working,
  locked,
  loading,
  refreshNow,
  page,
  issue,
  inspect,
  picked,
  pick,
  changePick,
  more,
}: InboxProps) {
  const actions = useRowMenu();
  return (
    <>
      <div className="i-filters">
        <div className="i-search">
          <Search />
          <input
            placeholder="Search issues or paste a URL"
            aria-label="Search issues"
            value={query.text}
            disabled={working}
            onChange={(e) => setQuery({ ...query, text: e.target.value })}
          />
          {query.text && (
            <button
              aria-label="Clear search"
              onClick={() => setQuery({ ...query, text: "" })}
            >
              <X />
            </button>
          )}
        </div>
        <div className="i-line">
          <select
            aria-label="Filter status"
            disabled={working}
            value={query.state}
            onChange={(e) =>
              setQuery({
                ...query,
                state: e.target.value as Query["state"],
              })
            }
          >
            <option value="open">Open</option>
            <option value="closed">Closed</option>
            <option value="all">All issues</option>
          </select>
          <button
            disabled={working}
            className={query.mine ? "chosen" : ""}
            onClick={() => setQuery({ ...query, mine: !query.mine })}
          >
            <UserRound />
            Assigned to me
          </button>
          <div className="spacer" />
          <button
            aria-label="Refresh issues"
            disabled={loading || working}
            onClick={() => refreshNow()}
          >
            <RefreshCw className={loading ? "spin" : ""} />
          </button>
        </div>
      </div>
      <div className="i-line i-all">
        <Checkbox
          label="Select visible issues"
          disabled={locked || !page.items.length}
          checked={
            !!picked.length && picked.length === Math.min(page.items.length, 30)
          }
          onChange={() => {
            pick(picked.length ? [] : page.items.slice(0, 30).map((i) => i.id));
          }}
        />
        {picked.length
          ? picked.length + " selected"
          : page.items.length === 1
            ? "1 issue"
            : page.items.length + " issues"}
        <div className="spacer" />
        <small>Recently updated</small>
      </div>
      <div className="i-scroll">
        {actions.menu}
        {loading && !page.items.length && <Skeleton label="Loading issues…" />}
        {page.items.map((i) => (
          <div
            {...actions.handlers([
              {
                name: "Open issue",
                run: () => inspect(i.id),
                disabled: working,
              },
              {
                name: picked.includes(i.id) ? "Deselect issue" : "Select issue",
                run: () => changePick(i.id),
                disabled:
                  locked || (!picked.includes(i.id) && picked.length >= 30),
              },
              {
                name: "Copy issue link",
                run: () => void navigator.clipboard.writeText(i.url),
              },
            ])}
            className={"i-row " + (issue?.id === i.id ? "chosen" : "")}
            key={i.id}
          >
            <Checkbox
              label={"Select " + i.display}
              checked={picked.includes(i.id)}
              disabled={
                locked || (!picked.includes(i.id) && picked.length === 30)
              }
              onChange={() => changePick(i.id)}
            />
            <button
              disabled={working}
              onClick={() => {
                inspect(i.id);
              }}
            >
              <div className="i-line i-muted">
                <IssueIcon issue={i} />
                {i.display}
                <div className="spacer" />
                {!!i.comments && (
                  <span className="i-comments">
                    <MessageSquare />
                    {i.comments}
                    {i.moreComments && "+"}
                  </span>
                )}
                {shortTime(i.updated)}
              </div>
              <strong>{i.title}</strong>
              <div className="i-line i-wrap">
                <Labels values={i.labels.slice(0, 3)} />
              </div>
            </button>
          </div>
        ))}
        {page.partial && (
          <p className="i-pad">
            Some issues could not be loaded safely. Refresh or check the
            tracker.
          </p>
        )}
        {!loading && !page.items.length && !page.partial && (
          <p className="i-pad">No matching issues.</p>
        )}
        {page.next && (
          <button disabled={loading} onClick={more}>
            Load more
          </button>
        )}
      </div>
    </>
  );
}
type DraftProps = {
  tab: "Drafts" | "Activity";
  records: Draft[];
  item?: Draft;
  selected: Draft[];
  check: (ids: string[]) => void;
  changeCheck: (id: string) => void;
  view: (id: string) => void;
  locked: boolean;
  review: (drafts: Draft[]) => void;
};
export function DraftList({
  tab,
  records,
  item,
  selected,
  check,
  changeCheck,
  view,
  locked,
  review,
}: DraftProps) {
  return (
    <>
      <div className="i-all i-line">
        {tab === "Drafts" && (
          <Checkbox
            label="Select all drafts"
            checked={
              selected.length > 0 &&
              selected.length === Math.min(30, records.filter(ready).length)
            }
            disabled={!records.some(ready)}
            onChange={() =>
              check(
                selected.length
                  ? []
                  : records
                      .filter(ready)
                      .slice(0, 30)
                      .map((d) => d.id),
              )
            }
          />
        )}
        {records.length}{" "}
        {tab === "Drafts" ? "local drafts" : "completed actions"}
      </div>
      <div className="i-scroll">
        {records.map((d) => (
          <div
            className={"i-row " + (item?.id === d.id ? "chosen" : "")}
            key={d.id}
          >
            {tab === "Drafts" && (
              <Checkbox
                label={"Select " + title(d)}
                checked={selected.includes(d)}
                onChange={() => changeCheck(d.id)}
                disabled={
                  !ready(d) || (selected.length >= 30 && !selected.includes(d))
                }
              />
            )}
            <button
              onClick={() => {
                view(d.id);
              }}
            >
              <div className="i-line i-muted">
                {d.status === "published" || d.status === "linked" ? (
                  <Check className="i-open" />
                ) : d.reason ? (
                  <Sparkles />
                ) : (
                  <ClipboardList />
                )}
                {actionLabel(d)}
                <div className="spacer" />
                {shortTime(d.updated)}
              </div>
              <strong>{title(d)}</strong>
              {d.status !== "draft" && <small>{d.status}</small>}
            </button>
          </div>
        ))}
      </div>
      {tab === "Drafts" && (
        <div className="i-pad">
          <Button
            className="wide"
            disabled={!selected.length || locked}
            onClick={() => review(selected)}
          >
            Review selected ({selected.length})
          </Button>
        </div>
      )}
    </>
  );
}
