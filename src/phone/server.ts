import type { Companion } from "./companion";
import type { PlanOffers } from "./offers";
import {
  randomBytes,
  randomInt,
  randomUUID,
  X509Certificate,
} from "node:crypto";
import { createServer, type Server } from "node:https";
import type { IncomingMessage, ServerResponse } from "node:http";
import { networkInterfaces } from "node:os";
import { generate } from "selfsigned";
import { toDataURL } from "qrcode";
import type { PhoneAction, PhoneState, RemoteTask } from "./types";

function addresses() {
  const result = new Map<string, string>();
  for (const [name, list] of Object.entries(networkInterfaces()))
    for (const a of list ?? [])
      if (
        a.family === "IPv4" &&
        !a.internal &&
        /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)
      )
        result.set(a.address, name);
  result.set("127.0.0.1", "This computer only");
  return [...result].map(([address, name]) => ({ address, name }));
}
const secret = () => randomBytes(32).toString("base64url");
type Connection = {
  server: Server;
  state: NonNullable<PhoneState["session"]>;
  invite?: string;
  token?: string;
  timer?: NodeJS.Timeout;
  companion?: Companion;
};
const html =
  '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Cheesesauce</title><link rel="stylesheet" href="/mobile.css"><body><div id="root"></div><script src="/mobile.js"></script></body></html>';
export class PhoneServer {
  private current?: Connection;
  private starting = false;
  private generation = 0;
  constructor(
    private tasks: () => RemoteTask[],
    private stop: (run: string) => boolean,
    private assets: { js: string; css: string },
    private offers: PlanOffers,
    private now = Date.now,
    private companion?: () => Companion,
  ) {}
  close() {
    this.offers.clear();
    this.generation++;
    const c = this.current;
    this.current = undefined;
    if (!c) return;
    clearTimeout(c.timer);
    c.server.close();
    c.server.closeAllConnections();
  }
  private valid(c: Connection) {
    if (this.current !== c) return false;
    if (this.now() < c.state.expires) return true;
    this.close();
    return false;
  }
  private expire(c: Connection, seconds: number) {
    clearTimeout(c.timer);
    c.state.expires = this.now() + seconds * 1000;
    c.timer = setTimeout(() => {
      if (this.current === c) this.close();
    }, seconds * 1000);
    c.timer.unref();
  }
  async handle(a: PhoneAction): Promise<PhoneState> {
    if (a.type === "disable") this.close();
    if (a.type === "enable") {
      if (this.current || this.starting)
        throw Error("Disable the existing connection first.");
      if (!addresses().some((row) => row.address === a.address))
        throw Error("Choose a private network interface.");
      this.starting = true;
      try {
        await this.listen(a.address, this.generation);
      } finally {
        this.starting = false;
      }
    }
    const c = this.current;
    if (a.type === "allow") {
      if (
        !c ||
        !this.valid(c) ||
        c.state.connected ||
        !c.token ||
        !c.state.request ||
        c.state.request !== a.request
      )
        throw Error("This pairing request expired.");
      delete c.state.request;
      delete c.state.code;
      c.state.connected = true;
      this.expire(c, 3600);
    }
    if (a.type === "share") {
      if (!c || !this.valid(c) || !c.state.connected || !c.companion)
        throw Error("Pair a phone first.");
      c.companion.share(a.key, a.shared);
    }
    if (a.type === "offer") {
      if (!c || !this.valid(c) || !c.state.connected)
        throw Error("Pair a phone first.");
      this.offers.send(a.id, a.version);
    }
    if (a.type === "withdraw" && this.offers.current()?.key === a.key)
      this.offers.clear();
    return {
      addresses: addresses(),
      session:
        c && this.valid(c)
          ? {
              ...c.state,
              offer: this.offers.current(),
              projects: c.state.connected ? c.companion?.projects() : undefined,
            }
          : undefined,
    };
  }
  private async listen(address: string, generation: number) {
    const keys = await generate([{ name: "commonName", value: address }], {
      algorithm: "sha256",
      notAfterDate: new Date(Date.now() + 7200000),
      extensions: [
        { name: "basicConstraints", cA: false },
        { name: "keyUsage", digitalSignature: true, keyEncipherment: true },
        { name: "extKeyUsage", serverAuth: true },
        { name: "subjectAltName", altNames: [{ type: 7, ip: address }] },
      ],
    });
    if (generation !== this.generation) return;
    const server = createServer({
      key: keys.private,
      cert: keys.cert,
      minVersion: "TLSv1.2",
      requestTimeout: 10000,
      headersTimeout: 10000,
      handshakeTimeout: 10000,
      maxHeaderSize: 8192,
    });
    server.maxConnections = 16;
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, address, () => {
          server.off("error", reject);
          resolve();
        });
      });
      server.on("error", () => {
        if (this.current?.server === server) this.close();
      });
      const bound = server.address();
      if (!bound || typeof bound === "string")
        throw Error("Could not start phone control.");
      const origin = "https://" + address + ":" + bound.port;
      const invite = secret(),
        pairUrl = origin + "/#" + invite;
      const qr = await toDataURL(pairUrl, { width: 256, margin: 3 });
      if (generation !== this.generation) {
        server.close();
        server.closeAllConnections();
        return;
      }
      const c: Connection = {
        server,
        invite,
        companion: this.companion?.(),
        state: {
          expires: 0,
          origin,
          fingerprint: new X509Certificate(keys.cert).fingerprint256,
          pairUrl,
          qr,
          connected: false,
        },
      };
      this.current = c;
      this.expire(c, 180);
      server.on("request", (req, res) => {
        void this.route(c, req, res).catch(() => {
          if (!res.headersSent) res.writeHead(400);
          res.end();
        });
      });
    } catch (e) {
      server.close();
      server.closeAllConnections();
      throw e;
    }
  }
  private async route(
    c: Connection,
    req: IncomingMessage,
    res: ServerResponse,
  ) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const reply = (
      status: number,
      data: unknown = {},
      mime = "application/json",
    ) => {
      res.writeHead(status, { "Content-Type": mime + "; charset=utf-8" });
      res.end(typeof data === "string" ? data : JSON.stringify(data));
    };
    const s = c.state;
    if (!this.valid(c) || "https://" + req.headers.host !== s.origin)
      return reply(403);
    if (req.method === "GET") {
      if (req.url === "/") return reply(200, html, "text/html");
      if (req.url === "/mobile.js")
        return reply(200, this.assets.js, "text/javascript");
      if (req.url === "/mobile.css")
        return reply(200, this.assets.css, "text/css");
      return reply(404);
    }
    if (
      req.method !== "POST" ||
      req.headers.origin !== s.origin ||
      req.headers["content-type"] !== "application/json"
    )
      return reply(403);
    let body = "";
    req.setEncoding("utf8");
    for await (const part of req) {
      body += part;
      if (body.length > (req.url === "/action" ? 4096 : 1024))
        return reply(413);
    }
    const data = JSON.parse(body);
    if (!this.valid(c)) return reply(403);
    if (req.url === "/pair") {
      if (!c.invite || data?.invite !== c.invite) return reply(403);
      delete c.invite;
      delete s.qr;
      delete s.pairUrl;
      c.token = secret();
      s.request = randomUUID();
      s.code = String(randomInt(100000, 1000000));
      return reply(200, { token: c.token, code: s.code });
    }
    if (!c.token || req.headers.authorization !== "Bearer " + c.token)
      return reply(403);
    if (req.url === "/action" && s.connected && c.companion) {
      const receipt = await c.companion.act(data, () => this.valid(c));
      return this.valid(c) ? reply(200, { receipt }) : reply(403);
    }
    if (req.url === "/state") {
      const extra = s.connected
        ? c.companion?.state(data?.selected, data?.reconcile)
        : undefined;
      return reply(
        200,
        s.connected
          ? {
              ...extra,
              tasks: [...this.tasks(), ...(extra?.tasks ?? [])],
              expires: s.expires,
              offer: this.offers.current(),
            }
          : { code: s.code },
      );
    }
    if (
      s.connected &&
      (req.url === "/approve" || req.url === "/decline") &&
      typeof data?.key === "string"
    ) {
      const ok = await this.offers
        .decide(data.key, req.url === "/approve")
        .catch(() => false);
      return reply(ok ? 200 : 409);
    }
    if (
      req.url === "/stop" &&
      s.connected &&
      typeof data?.run === "string" &&
      data.run
    )
      return reply(this.stop(data.run) ? 200 : 409);
    return reply(403);
  }
}
