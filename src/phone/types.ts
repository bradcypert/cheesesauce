import type { Branch, Plan } from "../tasks/types";
export type PlanOffer = {
  version: number;
  plan: Plan;
  title: string;
  base: Branch;
  project: string;
  model: string;
  key: string;
  expires: number;
};
export type PhoneAction =
  | { type: "share"; key: string; shared: boolean }
  | { type: "offer"; id: string; version: number }
  | { type: "withdraw"; key: string }
  | { type: "state" | "disable" }
  | { type: "enable"; address: string }
  | { type: "allow"; request: string };
export type PhoneState = {
  addresses: { address: string; name: string }[];
  session?: {
    origin: string;
    fingerprint: string;
    expires: number;
    pairUrl?: string;
    qr?: string;
    request?: string;
    code?: string;
    connected: boolean;
    projects?: Share[];
    offer?: PlanOffer;
  };
};
export type RemoteTask = {
  activity?: Activity;
  title: string;
  status: string;
  run?: string;
  passed?: number;
  total?: number;
  failed?: number;
  pr?: number;
  active: boolean;
};
export type MobileState = { code: string } | Dashboard;

export type Share = {
  key: string;
  name: string;
  provider: string;
  shared: boolean;
};
export type Operation = "pause" | "resume" | "steer" | "run" | "skip";
export type Decision = {
  key: string;
  ticket: string;
  op: Operation;
  instruction?: string;
};
export type Activity = {
  key: string;
  project: string;
  group: "Needs you" | "Running" | "Upcoming" | "Recent";
  start?: import("../schedules/time").Start;
  next?: import("../schedules/time").Start;
  kind: "Routine" | "Scheduled task" | "Task";
  updated: number;
};
export type Report = {
  key: string;
  ticket: string;
  actions: Operation[];
  agent: string;
  reason?: string;
  summary?: string;
  step?: string;
  remaining: number;
  files: string[];
  commands: string[];
  changed?: string[];
  outdated?: boolean;
  checks: { name: string; status: string; excerpt?: string }[];
  guidance?: { used: number; waiting: number; ended: boolean };
  missed?: { count: number; first?: number };
  blocker?: string;
};
export type Dashboard = {
  tasks: RemoteTask[];
  expires: number;
  offer?: PlanOffer;
  report?: Report;
  receipt?: string;
  shared?: number;
};
