import type { AgentProvider, Turn } from "../provider";
import type { Model } from "../shared";
import { authorize, renew, resource, revoke, type AuthData } from "./auth";
import { runCodex } from "./runtime";

export interface Vault {
  data: AuthData;
  persistent: boolean;
  save(): void;
}
export class CodexProvider implements AgentProvider {
  private models: Model[] = [];
  private refreshing?: Promise<string>;
  constructor(
    private vault: Vault,
    private runtime: string,
    private home: string,
    private open: (url: string) => Promise<void>,
  ) {}
  private current() {
    const d = this.vault.data;
    return d.accounts.find((a) => a.id === d.active);
  }
  info() {
    const d = this.vault.data;
    return {
      id: "codex",
      name: "Codex",
      loginLabel: "Continue with ChatGPT",
      planLabel: "Using ChatGPT plan",
      loginHint: "Sign in to send messages using your ChatGPT plan.",
      welcomeTitle: "You’re using your ChatGPT plan",
      welcomeDetail:
        "Eligible requests use your plan allowance or credits. You can review limits in ChatGPT settings.",
      persistent: this.vault.persistent,
      active: d.active,
      welcome: !!d.active && !d.welcomed,
      accounts: d.accounts.map(({ id, label, tokens }) => ({
        id,
        label,
        connected: !!tokens,
      })),
      models: this.models,
      capabilities: { interrupt: true, readOnly: true, resume: true },
    };
  }
  manageUsage() {
    return this.open("https://chatgpt.com/settings/usage");
  }
  dismissWelcome() {
    this.vault.data.welcomed = true;
    this.vault.save();
  }
  async connect(signal: AbortSignal, id?: string) {
    const d = this.vault.data,
      prev = d.accounts.find((a) => a.id === id);
    const account = prev?.tokens
      ? prev
      : await authorize(d.host, this.open, signal, prev);
    d.accounts = [account, ...d.accounts.filter((a) => a.id !== account.id)];
    d.active = account.id;
    this.vault.save();
    this.models = [];
    await this.loadModels();
  }
  async disconnect() {
    const a = this.current();
    if (!a) return;
    try {
      await revoke(a);
    } catch {
      throw Error(
        "Signed out locally. Check ChatGPT settings to revoke the remote session.",
      );
    } finally {
      delete a.tokens;
      delete this.vault.data.active;
      this.models = [];
      this.vault.save();
    }
  }
  private async access() {
    const account = this.current();
    if (!account?.tokens) throw Error("Please sign in.");
    if (account.tokens.expires > Date.now() + 120000)
      return account.tokens.access;
    return (this.refreshing ??= renew(account)
      .then((tokens) => {
        if (!account.tokens) throw Error("Please sign in again.");
        account.tokens = tokens;
        this.vault.save();
        return tokens.access;
      })
      .finally(() => {
        this.refreshing = undefined;
      }));
  }
  async loadModels() {
    const account = this.current();
    const result = await fetch(resource + "/models", {
      headers: { Authorization: "Bearer " + (await this.access()) },
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
    if (!result.ok)
      throw Error(
        "Could not load ChatGPT models (" +
          result.status +
          "). Retry or sign in again.",
      );
    const { models } = (await result.json()) as {
      models: { slug: string; display_name?: string; visibility: string }[];
    };
    if (account !== this.current()) return;
    this.models = models
      .filter((m) => m.visibility === "list" && typeof m.slug === "string")
      .map((m) => ({ id: m.slug, label: m.display_name || m.slug }));
    if (!this.models.length)
      throw Error("No models available for this ChatGPT account.");
  }
  async run(t: Turn) {
    const token = await this.access();
    t.signal.throwIfAborted();
    await runCodex(this.runtime, this.home, token, t);
  }
}
