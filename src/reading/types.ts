import type { FileDiff } from "../review/diff";
import type { Audience } from "../workspace/model";

export type PullKey = {
  host: string;
  account: string;
  repository: string;
  repositoryId: string;
  number: number;
};
export type Source =
  | { kind: "pull"; ticket: string }
  | { kind: "local"; task: string; head: string; base: string };
export type Side = "old" | "next";
export type Position = {
  path: string;
  line: number;
  column: number;
  side: Side;
};
export type Hit = Position & {
  text: string;
  kind: "Definition" | "Reference" | "Implementation" | "Caller" | "Text match";
};
export type Inspection = {
  hits: Hit[];
  hover?: string;
  warning?: string;
  server?: string;
};
export type PullData = {
  key: PullKey;
  title: string;
  author: string;
  body: string;
  head: string;
  base: string;
  mergeBase: string;
  branch: string;
  target: string;
  files: FileDiff[];
  warnings: string[];
  discussion: { author: string; text: string; path?: string; line?: number }[];
  checks: { name: string; status: string }[];
};
export type Launch = {
  source: Source;
  pull: PullData;
  memory: Record<string, string>;
};
export type NavigationPreview = {
  language: string;
  server: string;
  paths: string[];
  limited: boolean;
  side: Side;
  token: string;
  remote: boolean;
};
export type Request =
  | { type: "open"; key: PullKey }
  | { type: "save"; source: Source; key: string; value: string | null }
  | { type: "close" | "verify"; source: Source }
  | { type: "read"; source: Source; side: Side; path: string }
  | { type: "preview" | "lookup"; source: Source; position: Position }
  | { type: "enable"; source: Source; token: string }
  | { type: "cancel"; source: Source };
export type Response = {
  launch?: Launch;
  text?: string;
  preview?: NavigationPreview;
  inspection?: Inspection;
  warning?: string;
};
export type ReadingBridge = (
  owner: Audience,
  request: Request,
) => Promise<Response>;
