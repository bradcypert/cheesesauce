import type { PullKey, PullData, Outgoing, Receipt } from "./types";
export interface Snapshot {
  list(): Promise<{ paths: string[]; limited: boolean }>;
  read(path: string): Promise<string>;
}
export type Comparison = { old: Snapshot; next: Snapshot };
export interface AuthorHost {
  resolve(url: string): Promise<PullKey>;
  details(data: PullData): Promise<import("./types").AuthorDetails>;
  reply(key: PullKey, root: string, body: string): Promise<string>;
  log(data: PullData, job: string): Promise<string>;
}
export interface ReviewHost {
  readonly authors?: AuthorHost;
  readonly publication?: ReviewPublisher;
  open(key: PullKey): Promise<PullData>;
  verify(data: PullData): Promise<void>;
  sources(data: PullData): Comparison;
}

export interface ReviewPublisher {
  inspect(data: PullData): Promise<{ login: string; existing: number[] }>;
  publish(data: PullData, review: Outgoing, login: string): Promise<Receipt>;
  recover(
    key: PullKey,
    review: Outgoing,
    existing: number[],
  ): Promise<Receipt | undefined>;
  since(data: PullData, previous: string): Promise<PullData>;
  status(
    key: PullKey,
  ): Promise<{ title: string; head: string; base: string; login: string }>;
}
