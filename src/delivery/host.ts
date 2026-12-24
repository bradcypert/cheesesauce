import type { Destination, Inbox, Pull, Lifecycle } from "./types";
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
  lifecycle(
    destination: Destination,
    pull: Pull,
    branch: string,
  ): Promise<Lifecycle>;
  openRelease(destination: Destination, tag: string): Promise<void>;
  open(pull: Pull): Promise<void>;
}
