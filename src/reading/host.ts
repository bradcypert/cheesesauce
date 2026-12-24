import type { PullKey, PullData } from "./types";
export interface Snapshot {
  list(): Promise<{ paths: string[]; limited: boolean }>;
  read(path: string): Promise<string>;
}
export type Comparison = { old: Snapshot; next: Snapshot };
export interface ReviewHost {
  open(key: PullKey): Promise<PullData>;
  verify(data: PullData): Promise<void>;
  sources(data: PullData): Comparison;
}
