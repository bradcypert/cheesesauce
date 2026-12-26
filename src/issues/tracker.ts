import type {
  Catalog,
  Change,
  Comment,
  Identity,
  Issue,
  Page,
  Project,
  Query,
  TrackerInfo,
} from "./types";

export type Relationship = "parent" | "blocked";
export type Workflow = {
  id: string;
  name: string;
  kind: "started" | "completed";
};
export type RelationState = "present" | "available" | "occupied";
// A project is a repository on GitHub and can be a team or project on other trackers.
// IDs are stable, keys and cursors are opaque provider values.
export interface Tracker {
  info: TrackerInfo;
  configure?(key: string | null): Promise<void>;
  identity(): Promise<Identity>;
  projects(cursor?: string): Promise<Page<Project>>;
  project(name: string): Promise<Project>;
  search(project: Project, query: Query): Promise<Page<Issue>>;
  get(project: Project, key: string): Promise<Issue>;
  comments(
    project: Project,
    key: string,
    cursor?: string,
  ): Promise<Page<Comment>>;
  catalog(project: Project): Promise<Catalog>;
  workflows?(project: Project): Promise<Workflow[]>;
  relationships?: Relationship[];
  relation?(
    project: Project,
    issue: Issue,
    kind: Relationship,
    target: Issue,
  ): Promise<RelationState>;
  relate?(
    project: Project,
    issue: Issue,
    kind: Relationship,
    target: Issue,
  ): Promise<void>;
  publish(
    project: Project,
    change: Change,
    workflow?: Workflow,
  ): Promise<{
    url: string;
    display: string;
    warning?: string;
    identity?: { id: string; key: string };
  }>;
  validUrl(url: string): boolean;
}
// A definitive rejection can be retried. Transport errors after dispatch need reconciliation.
export class Rejected extends Error {}
// A missing record may also mean access was withdrawn. Never infer deletion.
export class NotFound extends Rejected {}
// Throttled writes were rejected, but a throttled read says nothing about access.
export class RateLimited extends Rejected {}

// Isolate row validation from transport and pagination. Detail and write paths
// still require a complete, valid record.
export function readRows<T, U>(rows: T[], parse: (row: T) => U): Page<U> {
  const items: U[] = [];
  for (const row of rows) {
    try {
      items.push(parse(row));
    } catch {
      // The caller reports incomplete coverage and keeps the original cursor.
    }
  }
  return items.length === rows.length ? { items } : { items, partial: true };
}
