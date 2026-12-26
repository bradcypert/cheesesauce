import type { Attachment, ProviderInfo } from "./shared";

export type Turn = {
  purpose?: "task" | "explore";
  text: string;
  files: Attachment[];
  model: string;
  continuation?: string;
  signal: AbortSignal;
  onContinuation: (ref: string) => void;
  onText: (text: string) => void;
};

// Providers own credentials and protocol-specific conversation identifiers.
// The session service sees an opaque continuation and plain assistant text.
export interface AgentProvider {
  info(): ProviderInfo;
  connect(signal: AbortSignal, account?: string): Promise<void>;
  disconnect(): Promise<void>;
  dismissWelcome(): void;
  manageUsage(): Promise<void>;
  loadModels(): Promise<void>;
  verify?(signal: AbortSignal): Promise<void>;
  run(turn: Turn): Promise<void>;
}
