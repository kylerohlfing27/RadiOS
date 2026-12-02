// OAuth clients registered ahead of time for MCP servers that offer no dynamic client registration
// (RFC 7591), such as HubSpot's, whose operator creates a client in the server's own console and
// receives a client ID and secret for it.
//
// The deployment supplies them as one Worker secret, `MCP_OAUTH_CLIENTS`: a JSON object mapping a
// server's host to its client, e.g. `{"mcp.hubspot.com":{"clientId":"…","clientSecret":"…"}}`.
// A server whose host is listed authorizes with that client and is never registered; every other
// server keeps dynamic registration. The secret is never logged and never stored: it is read from
// the environment each time a client is needed.

/** A client registered ahead of time, in the shape the MCP SDK's OAuth provider returns. */
export type PreregisteredClient = {
  client_id: string;
  client_secret: string;
};

/** The configured clients, by lower-cased host, and whether the setting was there but unusable. */
export type PreregisteredClients = {
  byHost: ReadonlyMap<string, PreregisteredClient>;
  /** True when `MCP_OAUTH_CLIENTS` is set but is not a JSON object of `{ clientId, clientSecret }`. */
  invalid: boolean;
};

const NONE: PreregisteredClients = { byHost: new Map(), invalid: false };
const INVALID: PreregisteredClients = { byHost: new Map(), invalid: true };

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

/**
 * Parses `MCP_OAUTH_CLIENTS`. Unset or blank configures nothing. Anything malformed, including one
 * bad entry, is reported as invalid and configures nothing, so a typo can't half-apply.
 */
export function parsePreregisteredClients(configured: string | undefined): PreregisteredClients {
  if (configured === undefined || configured.trim() === "") return NONE;
  let parsed: unknown;
  try {
    parsed = JSON.parse(configured);
  } catch {
    return INVALID;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return INVALID;
  const byHost = new Map<string, PreregisteredClient>();
  for (const [host, entry] of Object.entries(parsed)) {
    if (typeof entry !== "object" || entry === null) return INVALID;
    const { clientId, clientSecret } = entry as { clientId?: unknown; clientSecret?: unknown };
    const key = host.trim().toLowerCase();
    if (key === "" || key.includes("/") || !isNonEmptyString(clientId) || !isNonEmptyString(clientSecret)) {
      return INVALID;
    }
    byHost.set(key, { client_id: clientId.trim(), client_secret: clientSecret.trim() });
  }
  return { byHost, invalid: false };
}

/**
 * The client registered ahead of time for the server at `endpoint`, matched on its host (with any
 * port), or undefined when it has none and should register dynamically.
 */
export function preregisteredClientFor(clients: PreregisteredClients, endpoint: string): PreregisteredClient | undefined {
  let host: string;
  try {
    host = new URL(endpoint).host.toLowerCase();
  } catch {
    return undefined;
  }
  return clients.byHost.get(host);
}
