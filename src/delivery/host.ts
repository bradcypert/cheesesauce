import type { Destination, Inbox, Pull } from "./types";
export type Target = {
  repository: string;
  branch: string;
  base: string;
  start: string;
  head: string;
};
export type Remote = {
  destination: Destination;
  baseHead: string;
  remoteHead?: string;
  existing?: Pull;
};
export interface CodeHost {
  inspect(target: Target): Promise<Remote>;
  push(target: Target, folder: string): Promise<void>;
  draft(target: Target, title: string, body: string): Promise<Pull>;
  feedback(target: Target, pull: Pull): Promise<Inbox>;
  open(pull: Pull): Promise<void>;
}
