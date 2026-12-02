// OAuth clients registered ahead of time (MCP_OAUTH_CLIENTS), for servers such as HubSpot's that
// offer no dynamic client registration: parsing the setting, and an account authorizing, refreshing
// and revoking with such a client while every other server still registers.

import { afterEach, describe, expect, it, vi } from "vitest";

import { McpAuthRequiredError } from "../src/client.js";
import { McpAccountBase, type AccountEnv, type ConnectedServer } from "../src/account.js";
import { parsePreregisteredClients, preregisteredClientFor } from "../src/preregistered-clients.js";

const SECRET = "hubspot-client-secret-5d1e";
const CLIENTS = JSON.stringify({ "MCP.Example": { clientId: " preregistered-id ", clientSecret: SECRET } });

describe("parsePreregisteredClients", () => {
  it("configures nothing when unset or blank", () => {
    expect(parsePreregisteredClients(undefined)).toEqual({ byHost: new Map(), invalid: false });
    expect(parsePreregisteredClients("  ")).toEqual({ byHost: new Map(), invalid: false });
  });

  it("maps lower-cased hosts to trimmed credentials", () => {
    const clients = parsePreregisteredClients(CLIENTS);
    expect(clients.invalid).toBe(false);
    expect(clients.byHost.get("mcp.example")).toEqual({ client_id: "preregistered-id", client_secret: SECRET });
  });

  it("refuses the whole setting for malformed JSON or any incomplete entry", () => {
    for (const bad of [
      "{not json", "[]", "\"mcp.example\"",
      JSON.stringify({ "mcp.example": { clientId: "id" } }),
      JSON.stringify({ "mcp.example": { clientId: "id", clientSecret: "" } }),
      JSON.stringify({ "https://mcp.example/": { clientId: "id", clientSecret: "s" } }),
      JSON.stringify({ "ok.example": { clientId: "id", clientSecret: "s" }, "bad.example": "id" }),
    ]) {
      expect(parsePreregisteredClients(bad), bad).toEqual({ byHost: new Map(), invalid: true });
    }
  });

  it("matches an endpoint on its host, with any port, in any case", () => {
    const clients = parsePreregisteredClients(JSON.stringify({
      "mcp.example": { clientId: "a", clientSecret: "s" },
      "local.example:8443": { clientId: "b", clientSecret: "s" },
    }));
    expect(preregisteredClientFor(clients, "https://MCP.example/")?.client_id).toBe("a");
    expect(preregisteredClientFor(clients, "https://local.example:8443/mcp")?.client_id).toBe("b");
    expect(preregisteredClientFor(clients, "https://local.example/mcp")).toBeUndefined();
    expect(preregisteredClientFor(clients, "https://other.example/mcp")).toBeUndefined();
    expect(preregisteredClientFor(clients, "not a url")).toBeUndefined();
  });
});

function fakeContext() {
  const values = new Map<string, unknown>();
  return {
    values,
    id: { toString: () => "account-id" },
    storage: {
      async deleteAlarm() {},
      async setAlarm() {},
      async deleteAll() { values.clear(); },
      kv: {
        get<T>(key: string) { return values.get(key) as T | undefined; },
        put<T>(key: string, value: T) { values.set(key, value); },
        delete(key: string) { values.delete(key); },
      },
    },
  };
}

const warnings: unknown[][] = [];
const testLog = { with() { return testLog; }, info() {}, warn(...args: unknown[]) { warnings.push(args); } };

class OAuthFlowAccount extends McpAccountBase<AccountEnv> {
  protected baseUrl(): string { return "https://gatekeeper.example"; }
  protected log(): never { return testLog as never; }
  protected mintAccount(): never { return {} as never; }
  protected override async probe(_server: ConnectedServer, accessToken: string | null): Promise<never> {
    if (!accessToken) throw new McpAuthRequiredError("authorization required", null);
    return { info: { serverInfo: { name: "Acme" } }, sessionId: `session-for-${accessToken}` } as never;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  warnings.length = 0;
});

type Recorded = { url: string; body: string; authorization: string | null };

// An authorization server whose metadata asks for client_secret_post, as HubSpot's does. It offers
// registration only when `registers` is set, and records every request after discovery.
function stubAuthServer(registers: boolean): Recorded[] {
  const requests: Recorded[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("oauth-protected-resource")) {
      return Response.json({ resource: "https://mcp.example/mcp", authorization_servers: ["https://auth.example"] });
    }
    if (url.includes("oauth-authorization-server")) {
      return Response.json({
        issuer: "https://auth.example",
        authorization_endpoint: "https://auth.example/authorize",
        token_endpoint: "https://auth.example/token",
        revocation_endpoint: "https://auth.example/revoke",
        ...(registers ? { registration_endpoint: "https://auth.example/register" } : {}),
        response_types_supported: ["code"],
        token_endpoint_auth_methods_supported: ["client_secret_post"],
      });
    }
    const headers = new Headers(init?.headers);
    requests.push({ url, body: String(init?.body ?? ""), authorization: headers.get("authorization") });
    if (url === "https://auth.example/register" && registers) {
      return Response.json({
        client_id: "registered-id",
        redirect_uris: ["https://gatekeeper.example/oauth"],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      });
    }
    if (url === "https://auth.example/token") {
      return Response.json({ access_token: "access-token", refresh_token: "refresh-token", token_type: "Bearer", expires_in: 3600 });
    }
    if (url === "https://auth.example/revoke") return new Response(null, { status: 200 });
    return new Response("", { status: 404 });
  });
  return requests;
}

const HANDOFF = { targetOrigin: "https://workshop.example", ticket: "c".repeat(64) };
const server = (endpoint: string): ConnectedServer =>
  ({ endpoint, serverId: "acme", serverName: "Acme", provenance: "user", auth: "oauth" });

// Runs the whole connect flow: the redirect, then the code exchange on its callback.
async function connect(env: AccountEnv, endpoint: string) {
  const context = fakeContext();
  const nonce = "9".repeat(64);
  const account = new OAuthFlowAccount(context as never, env);
  await account.setCallback({ complete: vi.fn(async () => HANDOFF) } as never, nonce);
  const outcome = await account.beginConnect(nonce, server(endpoint));
  expect(outcome.kind).toBe("redirect");
  const authorizeUrl = new URL((outcome as { url: string }).url);
  const state = authorizeUrl.searchParams.get("state")!;
  expect(await account.acceptAuthCode("authorization-code", state.slice(state.indexOf(":") + 1))).toEqual(HANDOFF);
  return { account, context, authorizeUrl };
}

describe("an account with a preregistered client", () => {
  it("authorizes with it, posting the secret to the token endpoint, and never registers", async () => {
    const requests = stubAuthServer(false);
    const { context, authorizeUrl } = await connect({ MCP_OAUTH_CLIENTS: CLIENTS }, "https://mcp.example/mcp");

    expect(authorizeUrl.searchParams.get("client_id")).toBe("preregistered-id");
    expect(authorizeUrl.searchParams.get("redirect_uri")).toBe("https://gatekeeper.example/oauth");
    expect(requests.some(({ url }) => url.endsWith("/register"))).toBe(false);
    const token = requests.find(({ url }) => url === "https://auth.example/token")!;
    const body = new URLSearchParams(token.body);
    expect(body.get("client_id")).toBe("preregistered-id");
    expect(body.get("client_secret")).toBe(SECRET);
    expect(token.authorization).toBeNull();
    expect(context.storage.kv.get<{ access_token: string }>("tokens")?.access_token).toBe("access-token");
  });

  it("stores neither the client nor its secret", async () => {
    stubAuthServer(false);
    const { context } = await connect({ MCP_OAUTH_CLIENTS: CLIENTS }, "https://mcp.example/mcp");
    expect(context.values.has("oauthClient")).toBe(false);
    expect(JSON.stringify([...context.values])).not.toContain(SECRET);
  });

  it("refreshes and revokes with it", async () => {
    const requests = stubAuthServer(false);
    const { account, context } = await connect({ MCP_OAUTH_CLIENTS: CLIENTS }, "https://mcp.example/mcp");
    context.storage.kv.put("tokens", {
      ...context.storage.kv.get<object>("tokens"), expiresAt: Date.now() - 1000,
    });
    requests.length = 0;

    await expect(account.getConnection("https://mcp.example/mcp")).resolves.toMatchObject({ authorization: "access-token" });
    const refresh = new URLSearchParams(requests.find(({ url }) => url === "https://auth.example/token")!.body);
    expect(refresh.get("grant_type")).toBe("refresh_token");
    expect(refresh.get("client_secret")).toBe(SECRET);

    await account.revoke();
    expect(requests.filter(({ url }) => url === "https://auth.example/revoke")).not.toHaveLength(0);
  });

  it("still registers a client for every other server", async () => {
    const requests = stubAuthServer(true);
    const other = JSON.stringify({ "elsewhere.example": { clientId: "x", clientSecret: "y" } });
    const { authorizeUrl } = await connect({ MCP_OAUTH_CLIENTS: other }, "https://mcp.example/mcp");
    expect(requests.some(({ url }) => url.endsWith("/register"))).toBe(true);
    expect(authorizeUrl.searchParams.get("client_id")).toBe("registered-id");
  });

  it("ignores a malformed setting, registering as usual, and logs it without its contents", async () => {
    stubAuthServer(true);
    const { authorizeUrl } = await connect({ MCP_OAUTH_CLIENTS: `{"mcp.example": ${JSON.stringify(SECRET)}` }, "https://mcp.example/mcp");
    expect(authorizeUrl.searchParams.get("client_id")).toBe("registered-id");
    expect(warnings.length).toBeGreaterThan(0);
    expect(JSON.stringify(warnings)).not.toContain(SECRET);
  });
});
