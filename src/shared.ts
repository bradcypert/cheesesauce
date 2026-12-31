export type Account = { id: string; label: string; connected: boolean };
export type Model = { id: string; label: string };
export type ProviderInfo = {
  id: string;
  name: string;
  loginLabel: string;
  planLabel: string;
  loginHint: string;
  welcomeTitle: string;
  welcomeDetail: string;
  accounts: Account[];
  active?: string;
  persistent: boolean;
  welcome: boolean;
  models: Model[];
  capabilities: { resume: boolean; interrupt: boolean; readOnly: boolean };
};
export type Attachment = { name: string; text: string };
export type Message = {
  role: "user" | "assistant" | "notice";
  text: string;
  files?: string[];
  evidence?: import("./explore/types").Evidence;
  version?: string;
};
export type Session = {
  memoryProject?: string;
  id: string;
  provider: string;
  account: string;
  title: string;
  model: string;
  messages: Message[];
  context?: import("./explore/types").Context;
  batch?: import("./explore/types").Batch;
  progress?: string;
  updated: number;
};
export type Snapshot = {
  providers: ProviderInfo[];
  taskProviders?: ProviderInfo[];
  sessions: Session[];
  running?: string;
};
export type Action =
  | { type: "get" | "stop" | "attach" | "cancelLogin" }
  | {
      type: "login" | "logout" | "usage" | "welcome" | "models";
      provider: string;
      account?: string;
    }
  | {
      type: "send";
      associate?: boolean;
      memory?: import("./memory/model").Selection;
      session?: string;
      provider: string;
      model: string;
      text: string;
      files: Attachment[];
    };
export type Bridge = {
  ideas: import("./ideas/model").Bridge;
  downloadProgress: (
    approval: string,
    listener: (count: number) => void,
  ) => () => void;
  memory: import("./memory/model").MemoryBridge;
  onMemory: (fn: (error?: string) => void) => () => void;
  projects: import("./projects/model").Bridge;
  reading: import("./reading/types").ReadingBridge;
  explore: import("./explore/types").ExploreBridge;
  workspace: import("./workspace/model").WorkspaceBridge;
  phone: (
    a: import("./phone/types").PhoneAction,
  ) => Promise<import("./phone/types").PhoneState>;
  tasks: import("./tasks/types").TaskBridge;
  backlog: import("./backlog/model").Bridge;
  sharing: import("./features/share-model").ShareBridge;
  issues: import("./issues/types").TrackerBridge;
  invoke(
    action: Action,
  ): Promise<{ state: Snapshot; files?: Attachment[]; error?: string }>;
  subscribe(callback: (state: Snapshot) => void): () => void;
};
declare global {
  interface Window {
    desktop: Bridge;
  }
}
