import type { Manager } from "../projects/model";

export type DirectoryReport = {
  dir: string;
  manager: Manager;
  source: string;
  local: number;
  note?: string;
  problem?: string;
  changed?: boolean;
};
export type Download = {
  name: string;
  version: string;
  kind: string;
  hosts: string[];
  dirs: string[];
  lookup: boolean;
  size?: number;
  invalid?: boolean;
};
export type Readiness = {
  tree: string;
  directories: DirectoryReport[];
  downloads: Download[];
  approval?: string;
  failure?: string;
};
