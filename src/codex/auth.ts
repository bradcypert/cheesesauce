import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { createRemoteJWKSet, jwtVerify } from "jose";

const issuer = "https://auth.openai.com";
export const resource = "https://api.openai.com/v1";
const tokenUrl = issuer + "/api/accounts/oauth/token";
const keys = createRemoteJWKSet(new URL(issuer + "/.well-known/jwks.json"));
const random = () => randomBytes(32).toString("base64url");
export type Tokens = { access: string; refresh: string; expires: number };
export type Identity = {
  id: string;
  client: string;
  sub: string;
  label: string;
  tokens?: Tokens;
};
export type AuthData = {
  host: string;
  accounts: Identity[];
  active?: string;
  welcomed?: boolean;
};
export function initial(): AuthData {
  return { host: "urn:uuid:" + randomUUID(), accounts: [] };
}
type Grant = {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
  id_token: string;
};
export function credentials(g: Grant, previous?: Tokens): Tokens {
  if (
    (!previous || g.scope !== undefined) &&
    !g.scope?.split(/\s+/).includes("chatgpt.tokens.use.direct")
  )
    throw Error(
      "ChatGPT plan access was not granted. Sign in with an eligible account and allow plan usage.",
    );
  const refresh = g.refresh_token || previous?.refresh;
  if (
    !refresh ||
    !g.access_token ||
    !Number.isFinite(g.expires_in) ||
    g.expires_in <= 0
  )
    throw Error("Incomplete ChatGPT credentials. Please sign in again.");
  return {
    access: g.access_token,
    refresh,
    expires: Date.now() + g.expires_in * 1000,
  };
}
async function exchange(
  fields: Record<string, string>,
  signal?: AbortSignal,
): Promise<Grant> {
  const res = await fetch(tokenUrl, {
    method: "POST",
    body: new URLSearchParams({ ...fields, resource }),
    redirect: "error",
    signal: AbortSignal.any([
      AbortSignal.timeout(20000),
      ...(signal ? [signal] : []),
    ]),
  });
  if (!res.ok)
    throw Error(
      "ChatGPT authorization failed (" +
        res.status +
        "). Please sign in again.",
    );
  return res.json();
}
export async function renew(account: Identity) {
  if (!account.tokens) throw Error("Please sign in again.");
  return credentials(
    await exchange({
      grant_type: "refresh_token",
      client_id: account.client,
      refresh_token: account.tokens.refresh,
    }),
    account.tokens,
  );
}
export async function revoke(account: Identity) {
  if (!account.tokens) return;
  const discovery = await fetch(issuer + "/.well-known/openid-configuration", {
    signal: AbortSignal.timeout(10000),
  });
  const url = new URL((await discovery.json()).revocation_endpoint);
  if (url.origin !== issuer) throw Error("Invalid revocation endpoint");
  const result = await fetch(url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({
      client_id: account.client,
      token_type_hint: "refresh_token",
      token: account.tokens.refresh,
    }),
  });
  if (!result.ok) throw Error("Revocation failed");
}
export async function authorize(
  host: string,
  open: (url: string) => Promise<void>,
  signal: AbortSignal,
  previous?: Identity,
) {
  const state = random(),
    nonce = random(),
    verifier = random();
  const server = createServer();
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(180000)]);
  try {
    await new Promise<void>((resolve, reject) =>
      server.once("error", reject).listen(0, "127.0.0.1", resolve),
    );
    const addr = server.address();
    if (!addr || typeof addr === "string")
      throw Error("Could not start browser callback.");
    const redirect = "http://127.0.0.1:" + addr.port + "/auth/callback";
    const params = new URLSearchParams({
      response_type: "code",
      client_id: previous?.client ?? "dynamic_agent_client",
      ext_agent_host_id: host,
      ...(previous ? {} : { agent_name_hint: "Cheesesauce" }),
      redirect_uri: redirect,
      resource,
      scope:
        "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
      state,
      nonce,
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    });
    const { client, code } = await new Promise<{
      client: string;
      code: string;
    }>((resolve, reject) => {
      const cancel = () =>
        reject(
          Error(
            signal.aborted
              ? "Sign-in cancelled."
              : "Sign-in timed out. Try again.",
          ),
        );
      if (timeout.aborted) return cancel();
      timeout.addEventListener("abort", cancel, { once: true });
      server.on("request", (req, res) => {
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        const url = URL.parse(req.url ?? "", redirect);
        if (
          req.method !== "GET" ||
          url?.pathname !== "/auth/callback" ||
          url.searchParams.get("state") !== state ||
          req.headers.host !== addr.address + ":" + addr.port
        ) {
          res.writeHead(400).end("Invalid sign-in request.");
          return;
        }
        const client = url.searchParams.get("client_id") ?? previous?.client;
        const code = url.searchParams.get("code");
        if (
          url.searchParams.has("error") ||
          !client ||
          client === "dynamic_agent_client" ||
          !code ||
          (previous && client !== previous.client)
        ) {
          res
            .writeHead(400)
            .end("Sign-in was not completed. Return to Cheesesauce.");
          reject(
            Error(
              "ChatGPT sign-in was declined or did not match this account.",
            ),
          );
          return;
        }
        res.end(
          "Return to Cheesesauce to finish connecting. You can close this tab.",
        );
        resolve({ client, code });
      });
      open(issuer + "/api/accounts/authorize?" + params).catch(reject);
    });
    server.close();
    const grant = await exchange(
      {
        grant_type: "authorization_code",
        client_id: client,
        code,
        code_verifier: verifier,
        redirect_uri: redirect,
      },
      timeout,
    );
    const { payload } = await jwtVerify(grant.id_token, keys, {
      issuer,
      audience: client,
      requiredClaims: ["sub", "exp", "nonce"],
    });
    if (
      !payload.sub ||
      payload.nonce !== nonce ||
      (previous && payload.sub !== previous.sub)
    )
      throw Error("Invalid ChatGPT account identity.");
    timeout.throwIfAborted();
    return {
      id: previous?.id ?? randomUUID(),
      client,
      sub: payload.sub,
      label:
        typeof payload.email === "string" ? payload.email : "ChatGPT account",
      tokens: credentials(grant),
    };
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
