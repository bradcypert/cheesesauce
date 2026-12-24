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
    offer?: PlanOffer;
  };
};
export type RemoteTask = {
  title: string;
  status: string;
  run?: string;
  passed?: number;
  total?: number;
  failed?: number;
  pr?: number;
  active: boolean;
};
export type MobileState =
  | { code: string }
  | { tasks: RemoteTask[]; expires: number; offer?: PlanOffer };
