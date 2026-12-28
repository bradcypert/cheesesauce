import type { Destination, Inbox, Pull, Lifecycle } from "./types";
import type { PullKey, AuthorDetails } from "../reading/types";
export type Target = {
  existingPull?: number;
  expected?: string;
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
  merges?: import("../features/merges").MergeHost;
  author?(key: PullKey, head: string, base: string): Promise<AuthorDetails>;
  fetchHead?(target: Target, root: string): Promise<void>;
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
