import { runId, interrupt } from "./phone/runs";
import type { RemoteTask } from "./phone/types";
import { randomUUID } from "node:crypto";
import type { AgentProvider } from "./provider";
import type { Action, Session, Snapshot } from "./shared";

export type RecordData = Session & { continuation?: string; pending?: boolean };
export interface Journal {
  list(): RecordData[];
  save(record: RecordData): void;
}
export function describe(error: unknown) {
  return error instanceof Error ? error.message : "Unexpected provider error.";
}
export class Sessions {
  private running?: { id: string; control: AbortController };
  private login?: AbortController;
  private records: RecordData[];
  constructor(
    private providers: AgentProvider[],
    private db: Journal,
    private notify: () => void,
  ) {
    this.records = db.list();
    for (const record of this.records)
      if (record.pending) {
        record.pending = false;
        record.messages.push({
          role: "notice",
          text: "The app closed during this response. Send a message to continue.",
        });
        db.save(record);
      }
  }
  snapshot(): Snapshot {
    const providers = this.providers.map((p) => p.info());
    return {
      providers,
      running: this.running?.id,
      sessions: this.records
        .filter((s) =>
          providers.some((p) => p.id === s.provider && p.active === s.account),
        )
        .map(({ continuation, pending, ...s }) => s),
    };
  }
  remoteStatus(): RemoteTask[] {
    return this.running
      ? [
          {
            title: "Agent conversation",
            status: this.running.control.signal.aborted
              ? "Stopping"
              : "Responding",
            active: true,
            run: runId(this.running.control),
          },
        ]
      : [];
  }
  stopRemote(id: string) {
    return interrupt(this.running?.control, id);
  }
  close() {
    this.login?.abort();
    this.running?.control.abort();
  }
  async act(a: Action) {
    if (a.type === "get" || a.type === "attach") return;
    if (a.type === "stop") {
      this.running?.control.abort();
      return;
    }
    if (a.type === "cancelLogin") {
      this.login?.abort();
      return;
    }
    if (!("provider" in a)) throw Error("Unknown request");
    const p = this.providers.find((p) => p.info().id === a.provider);
    if (!p) throw Error("Unknown provider");
    if (a.type === "usage") return p.manageUsage();
    if (a.type === "welcome") return p.dismissWelcome();
    if (this.running || this.login)
      throw Error("Finish the current operation first.");
    if (a.type === "login") {
      this.login = new AbortController();
      try {
        await p.connect(this.login.signal, a.account);
      } finally {
        this.login = undefined;
      }
      return;
    }
    if (a.type === "logout") return p.disconnect();
    if (a.type === "models") return p.loadModels();
    if (a.type !== "send") throw Error("Unknown request");
    const { active, models, capabilities } = p.info();
    if (!active || !capabilities.readOnly)
      throw Error("Connect a provider with read-only support.");
    if (!models.some((m) => m.id === a.model))
      throw Error("Select an available model.");
    if (
      !a.text.trim() ||
      a.text.length > 32000 ||
      a.files.length > 6 ||
      a.files.reduce((n, f) => n + Buffer.byteLength(f.text), 0) > 128 * 1024
    )
      throw Error(
        "Enter a prompt and choose up to six text files totaling 128 KB.",
      );
    const previous = this.records.find((s) => s.id === a.session);
    if (
      a.session &&
      (!previous ||
        previous.provider !== a.provider ||
        previous.account !== active)
    )
      throw Error("Session unavailable for this account.");
    if (previous?.continuation && !capabilities.resume)
      throw Error("This provider cannot resume sessions.");
    const s: RecordData = previous ?? {
      id: randomUUID(),
      account: active,
      provider: a.provider,
      title: a.text.trim().replace(/\s+/g, " ").slice(0, 72),
      messages: [],
      updated: 0,
      model: a.model,
    };
    s.model = a.model;
    s.updated = Date.now();
    s.pending = true;
    s.messages.push({
      role: "user",
      text: a.text,
      files: a.files.map((f) => f.name),
    });
    this.records = [s, ...this.records.filter((r) => r !== s)];
    this.db.save(s);
    const control = new AbortController();
    this.running = { id: s.id, control };
    void this.execute(p, s, a, control.signal);
  }
  private async execute(
    p: AgentProvider,
    s: RecordData,
    a: Extract<Action, { type: "send" }>,
    signal: AbortSignal,
  ) {
    const reply = { role: "assistant" as const, text: "" };
    try {
      await p.run({
        text: a.text,
        files: a.files,
        signal,
        model: s.model,
        continuation: s.continuation,
        onContinuation: (ref) => {
          s.continuation = ref;
          this.db.save(s);
        },
        onText: (text) => {
          if (!reply.text) s.messages.push(reply);
          reply.text = text;
          this.notify();
        },
      });
      if (!reply.text)
        throw Error("The agent returned no text. Try a different prompt.");
    } catch (e) {
      s.messages.push({
        role: "notice",
        text: signal.aborted ? "Response stopped." : describe(e),
      });
    } finally {
      s.pending = false;
      this.running = undefined;
      this.db.save(s);
      this.notify();
    }
  }
}
