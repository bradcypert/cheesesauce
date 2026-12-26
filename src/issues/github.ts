import { authoredPage } from "../reading/github-author";
import { incomingId, type Feed } from "../workspace/discovery";
import type { Incoming } from "../workspace/model";
import type { Identity } from "./types";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  RateLimited,
  readRows,
  Rejected,
  type Tracker,
  type Relationship,
} from "./tracker";
import type { Change, Issue, Page, Project, Query, TrackerInfo } from "./types";

export type Api = (
  path: string,
  method?: "GET" | "POST" | "PATCH",
  body?: unknown,
) => Promise<unknown>;
const setup =
  "Install GitHub CLI and run gh auth login in a terminal, then retry.";
export function githubBinary() {
  const paths =
    process.platform === "win32"
      ? [
          join(
            process.env.ProgramFiles || "C:\\Program Files",
            "GitHub CLI",
            "gh.exe",
          ),
        ]
      : ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh"];
  return paths.find(existsSync) ?? "gh";
}
class NotFound extends Rejected {}
// No token extraction. Pass all user content as JSON on stdin, never as shell arguments.
export const githubApi: Api = (endpoint, method = "GET", body) =>
  request(endpoint, method, body, process.env);
export function cliEnvironment() {
  const env = { ...process.env };
  for (const name of Object.keys(env))
    if (/TOKEN|SECRET|PASSWORD|API_KEY/i.test(name)) delete env[name];
  return {
    ...env,
    GH_PROMPT_DISABLED: "1",
    GH_NO_UPDATE_NOTIFIER: "1",
    GH_DEBUG: "",
  };
}
export const profileApi: Api = (endpoint, method = "GET", body) =>
  request(endpoint, method, body, cliEnvironment());
const request = (
  endpoint: string,
  method: string,
  body: unknown,
  env: NodeJS.ProcessEnv,
): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const args = [
      "api",
      "--hostname",
      "github.com",
      "--method",
      method,
      endpoint,
    ];
    if (body !== undefined) args.push("--input", "-");
    const child = execFile(
      githubBinary(),
      args,
      {
        windowsHide: true,
        timeout: 30000,
        maxBuffer: 16 * 1024 * 1024,
        encoding: "utf8",
        env: {
          ...env,
          GH_PROMPT_DISABLED: "1",
          GH_NO_UPDATE_NOTIFIER: "1",
          GH_DEBUG: "",
        },
      },
      (err, out, stderr) => {
        if (err) {
          const status = stderr.match(/HTTP (\d{3})/)?.[1];
          if (
            err.code === "ENOENT" ||
            status === "401" ||
            /auth login|not logged in/i.test(stderr)
          )
            return reject(new Rejected(setup));
          if (
            status === "429" ||
            (status === "403" && /rate limit|too many requests/i.test(stderr))
          )
            return reject(
              new RateLimited("GitHub rate limit reached. Try again later."),
            );
          if (status === "403")
            return reject(
              new Rejected(
                "GitHub denied this action. Check repository permissions.",
              ),
            );
          if (status === "404")
            return reject(
              new NotFound(
                "Repository or issue not found. Check your access and the destination.",
              ),
            );
          if (status === "422" || status === "400" || status === "410")
            return reject(
              new Rejected(
                "GitHub rejected the request. Check the issue fields and repository settings.",
              ),
            );
          return reject(
            Error("GitHub did not confirm the request. Check your connection."),
          );
        }
        try {
          resolve(JSON.parse(out));
        } catch {
          reject(Error("Invalid response from GitHub."));
        }
      },
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(body === undefined ? undefined : JSON.stringify(body));
  });
type User = { login: string; id: number };
type Repository = {
  full_name: string;
  id: number;
  private: boolean;
  visibility?: string;
  has_issues?: boolean;
  archived?: boolean;
};
type Raw = {
  id: number;
  number: number;
  title: string;
  body: string | null;
  labels: { name: string }[];
  assignees: User[];
  user: User;
  state: "open" | "closed";
  state_reason?: string;
  html_url: string;
  updated_at: string;
  comments: number;
  pull_request?: unknown;
  repository_url?: string;
};
function project(r: Repository): Project {
  return {
    id: String(r.id),
    name: r.full_name,
    private: r.private,
    ...(r.visibility === "internal" ? { visibility: "Internal" } : {}),
  };
}
function repo(name: string) {
  if (!/^[a-z0-9][a-z0-9-]*\/[\w.-]+$/i.test(name) || /\/(\.|\.\.)$/.test(name))
    throw new Rejected("Choose a repository or enter owner/repository.");
  return "repos/" + name;
}
function number(key: string) {
  if (!/^[1-9]\d*$/.test(key)) throw new Rejected("Invalid issue number.");
  return key;
}
function page(cursor = "1") {
  return number(cursor);
}
function parse(r: Raw, p: Project): Issue {
  if (r.pull_request)
    throw new Rejected("That number belongs to a pull request.");
  const url =
    "https://github.com/" + p.name + "/issues/" + number(String(r.number));
  if (r.html_url.toLowerCase() !== url.toLowerCase())
    throw new Rejected("The issue moved to another repository.");
  return {
    id: String(r.id),
    key: String(r.number),
    display: "#" + r.number,
    url,
    title: r.title,
    body: r.body ?? "",
    labels: r.labels.map((l) => l.name),
    assignees: r.assignees.map((a) => a.login),
    author: r.user?.login ?? "ghost",
    state: r.state,
    ...(r.state === "closed" && r.state_reason === "not_planned"
      ? { statusType: "canceled", statusName: "Closed as not planned" }
      : {}),
    updated: r.updated_at,
    version: r.updated_at,
    comments: r.comments,
  };
}
function next(count: number, cursor?: string, limit = 30) {
  return count === limit ? String(Number(page(cursor)) + 1) : undefined;
}
export class GitHub implements Tracker {
  info: TrackerInfo = {
    id: "github",
    name: "GitHub",
    projectLabel: "Repository",
    capabilities: ["create", "update", "comment"],
    setup,
  };
  constructor(private api: Api = githubApi) {}
  validUrl(url: string) {
    return /^https:\/\/github\.com\/[\w-]+\/[\w.-]+\/issues\/[1-9]\d*(#issuecomment-\d+)?$/.test(
      url,
    );
  }
  async identity() {
    const u = (await this.api("user")) as User;
    return { id: String(u.id), name: u.login };
  }
  readonly supportsAuthored = true;
  readonly supportsTeamReviews = true;
  async incoming(feed: Feed, user: Identity, cursor?: string) {
    if (feed === "authored") return authoredPage(this.api, user, cursor);
    cursor ??= "1";
    const review = feed !== "assignments";
    const filter = {
      assignments: "is:issue assignee:@me",
      reviews: "is:pr user-review-requested:@me",
      teamReviews: "is:pr review-requested:@me -user-review-requested:@me",
    }[feed];
    const params = new URLSearchParams({
      q: "is:open archived:false " + filter,
      sort: "updated",
      order: "desc",
      per_page: "25",
      page: page(cursor),
    });
    const response = (await this.api("search/issues?" + params)) as {
      items: Raw[];
      total_count: number;
      incomplete_results?: boolean;
    };
    let partial = !!response.incomplete_results;
    let denied = false;
    let throttled = false;
    const removed: string[] = [];
    const projects = new Map<string, Promise<Project | undefined>>();
    const items: Incoming[] = [];
    // Bound concurrent CLI children and confirm reviewer membership and head
    // against the PR itself. Search results can lag behind a withdrawal.
    for (let start = 0; start < response.items.length; start += 4) {
      if (throttled) break;
      await Promise.all(
        response.items.slice(start, start + 4).map(async (row) => {
          try {
            const kind = review ? "review" : "assignment";
            const id = String(row.id);
            const itemId = incomingId("github", user.id, kind, id);
            if (row.state === "closed") {
              removed.push(itemId);
              return;
            }
            if (row.state !== "open" || !!row.pull_request !== review) {
              partial = true;
              return;
            }
            const name = row.repository_url?.match(
              /^https:\/\/api\.github\.com\/repos\/([\w-]+\/[\w.-]+)$/,
            )?.[1];
            if (!name) {
              partial = true;
              return;
            }
            const base = repo(name),
              key = number(String(row.number));
            const url =
              "https://github.com/" +
              name +
              (review ? "/pull/" : "/issues/") +
              key;
            if (row.html_url.toLowerCase() !== url.toLowerCase()) {
              partial = true;
              return;
            }
            const item: Incoming = {
              id: itemId,
              provider: "GitHub",
              account: user.id,
              kind,
              project: name,
              title: row.title,
              display: (review ? "PR " : "") + "#" + key,
              version: row.updated_at,
              updated: Date.parse(row.updated_at),
              url,
            };
            if (review) {
              const pull = (await this.api(base + "/pulls/" + key)) as {
                state: string;
                user: User;
                head: { sha: string; ref: string };
                changed_files: number;
                additions: number;
                deletions: number;
                requested_reviewers: User[];
                requested_teams: { slug: string }[];
                base: { repo: Repository; ref: string };
                html_url: string;
              };
              if (pull.state === "closed" || String(pull.user.id) === user.id) {
                removed.push(itemId);
                return;
              }
              if (
                pull.state !== "open" ||
                pull.html_url.toLowerCase() !== url.toLowerCase()
              ) {
                partial = true;
                return;
              }
              item.team = !pull.requested_reviewers.some(
                (u) => String(u.id) === user.id,
              );
              if (
                pull.base.repo.archived ||
                item.team !== (feed === "teamReviews") ||
                (item.team && !pull.requested_teams.length)
              ) {
                removed.push(itemId);
                return;
              }
              item.version = pull.head.sha + ":" + row.updated_at;
              if (pull.user.login && pull.head.ref && pull.base.ref)
                item.details =
                  "@" +
                  pull.user.login +
                  " · " +
                  pull.head.ref +
                  " → " +
                  pull.base.ref +
                  " · " +
                  pull.changed_files +
                  " files · +" +
                  pull.additions +
                  " −" +
                  pull.deletions;
              item.scope = {
                provider: "github",
                user,
                project: project(pull.base.repo),
              };
            } else {
              if (!row.assignees.some((u) => String(u.id) === user.id)) {
                removed.push(itemId);
                return;
              }
              if (!projects.has(name))
                projects.set(name, this.activeProject(name));
              const project = await projects.get(name)!;
              if (!project) {
                removed.push(itemId);
                return;
              }
              item.scope = { provider: "github", user, project };
              item.issue = { id, key };
            }
            items.push(item);
          } catch (e) {
            // A detail lookup can lose access even when the search succeeded.
            // Keep other verified items, but never restore denied rows from cache.
            if (e instanceof RateLimited) throttled = true;
            else if (e instanceof Rejected) denied = true;
            else partial = true;
          }
        }),
      );
    }
    return {
      items,
      partial,
      denied,
      removed,
      throttled,
      next:
        response.total_count > Number(cursor) * 25
          ? String(Number(cursor) + 1)
          : undefined,
    };
  }
  async projects(cursor?: string) {
    const data = (await this.api(
      "user/repos?sort=pushed&per_page=50&page=" + page(cursor),
    )) as Repository[];
    return {
      items: data.filter((r) => r.has_issues && !r.archived).map(project),
      next: next(data.length, cursor, 50),
    };
  }
  private async activeProject(input: string) {
    const name = input
      .trim()
      .replace(/^https:\/\/github\.com\//i, "")
      .replace(/\/$/, "");
    const r = (await this.api(repo(name))) as Repository;
    return r.has_issues && !r.archived ? project(r) : undefined;
  }
  async project(input: string) {
    const active = await this.activeProject(input);
    if (!active)
      throw new Rejected("Choose an active repository with Issues enabled.");
    return active;
  }
  async get(p: Project, key: string) {
    return parse(
      (await this.api(repo(p.name) + "/issues/" + number(key))) as Raw,
      p,
    );
  }
  async search(p: Project, q: Query): Promise<Page<Issue>> {
    const term = q.text.trim();
    const exact =
      term.match(/^#?(\d+)$/) ??
      term.match(/^https:\/\/github\.com\/([\w-]+\/[\w.-]+)\/issues\/(\d+)$/i);
    if (exact) {
      if (exact[2] && exact[1].toLowerCase() !== p.name.toLowerCase())
        throw new Rejected("Switch repositories to open this issue.");
      return { items: [await this.get(p, exact[2] ?? exact[1])] };
    }
    const params = new URLSearchParams({
      per_page: "30",
      page: page(q.cursor),
      sort: "updated",
      order: "desc",
    });
    if (term) {
      const words = term
        .replace(/["\\:]/g, " ")
        .replace(/\b(AND|OR|NOT)\b/g, " ")
        .trim()
        .slice(0, 160);
      if (!words) throw new Rejected("Enter search words or an issue number.");
      params.set(
        "q",
        [
          `repo:${p.name}`,
          "is:issue",
          q.state === "all" ? "" : "is:" + q.state,
          q.mine ? "assignee:@me" : "",
          words,
        ].join(" "),
      );
      const result = (await this.api("search/issues?" + params)) as {
        items: Raw[];
        total_count: number;
      };
      return {
        ...readRows(
          result.items.filter((r) => !r.pull_request),
          (r) => parse(r, p),
        ),
        next:
          Number(page(q.cursor)) * 30 < Math.min(1000, result.total_count)
            ? next(result.items.length, q.cursor)
            : undefined,
      };
    }
    params.set("state", q.state);
    if (q.mine) params.set("assignee", (await this.identity()).name);
    const rows = (await this.api(repo(p.name) + "/issues?" + params)) as Raw[];
    return {
      ...readRows(
        rows.filter((r) => !r.pull_request),
        (r) => parse(r, p),
      ),
      next: next(rows.length, q.cursor),
    };
  }
  async comments(p: Project, key: string, cursor?: string) {
    const rows = (await this.api(
      repo(p.name) +
        "/issues/" +
        number(key) +
        "/comments?per_page=30&page=" +
        page(cursor),
    )) as { user: User; body: string; created_at: string }[];
    return {
      items: rows.map((r) => ({
        author: r.user?.login ?? "ghost",
        text: r.body,
        created: r.created_at,
      })),
      next: next(rows.length, cursor),
    };
  }
  async catalog(p: Project) {
    const [labels, people] = await Promise.all([
      this.api(repo(p.name) + "/labels?per_page=100"),
      this.api(repo(p.name) + "/assignees?per_page=100").catch(() => []),
    ]);
    return {
      labels: (labels as { name: string }[]).map((x) => x.name),
      assignees: (people as User[]).map((x) => x.login),
    };
  }
  relationships: Relationship[] = ["parent", "blocked"];
  async workflows() {
    return [{ id: "closed", kind: "completed" as const, name: "Closed" }];
  }
  async relation(p: Project, source: Issue, kind: Relationship, target: Issue) {
    const path = repo(p.name) + "/issues/" + number(source.key);
    if (kind === "parent") {
      try {
        const existing = (await this.api(path + "/parent")) as Raw;
        return String(existing.id) === target.id
          ? ("present" as const)
          : ("occupied" as const);
      } catch (e) {
        if (!(e instanceof NotFound)) throw e;
      }
    } else {
      const rows = (await this.api(
        path + "/dependencies/blocked_by?per_page=100",
      )) as Raw[];
      if (rows.some((row) => String(row.id) === target.id))
        return "present" as const;
      if (rows.length >= 100)
        throw new Rejected("Check this dependency in GitHub.");
    }
    return "available" as const;
  }
  async relate(p: Project, source: Issue, kind: Relationship, target: Issue) {
    const parent = kind === "parent",
      issue = parent ? target : source;
    const id = Number(number(parent ? source.id : target.id));
    if (!Number.isSafeInteger(id))
      throw new Rejected("Invalid GitHub issue identity.");
    await this.api(
      repo(p.name) +
        "/issues/" +
        number(issue.key) +
        (parent ? "/sub_issues" : "/dependencies/blocked_by"),
      "POST",
      parent ? { sub_issue_id: id, replace_parent: false } : { issue_id: id },
    );
  }
  async publish(p: Project, c: Change) {
    const path =
      repo(p.name) +
      "/issues" +
      (c.kind === "create" ? "" : "/" + number(c.before!.key));
    if (c.kind === "comment") {
      const comment = (await this.api(path + "/comments", "POST", {
        body: c.fields.body,
      })) as { html_url: string };
      if (
        !this.validUrl(comment.html_url) ||
        !comment.html_url
          .toLowerCase()
          .startsWith(c.before!.url.toLowerCase() + "#issuecomment-")
      )
        throw Error("GitHub did not confirm this comment.");
      return { display: c.before!.display, url: comment.html_url };
    }
    const response = await this.api(
      path,
      c.kind === "create" ? "POST" : "PATCH",
      c.fields,
    );
    // Only an explicit rejection from the request itself makes a retry safe.
    let result: Issue;
    try {
      result = parse(response as Raw, p);
      if (c.before && result.id !== c.before.id) throw Error();
    } catch {
      throw Error("GitHub did not confirm the expected issue.");
    }
    const missing = (["labels", "assignees"] as const).filter(
      (k) =>
        c.fields[k] &&
        JSON.stringify([...c.fields[k]!].sort()) !==
          JSON.stringify([...result[k]].sort()),
    );
    return {
      identity: { id: result.id, key: result.key },
      display: result.display,
      url: result.url,
      warning: missing.length
        ? "GitHub did not apply all " +
          missing.join(" and ") +
          ". Check your permissions."
        : undefined,
    };
  }
}
