# HubSpot gatekeeper

HubSpot's remote MCP server (`https://mcp.hubspot.com/`) as a named connector. A user clicks the
HubSpot tile, signs in to HubSpot, and is connected: there is no endpoint to type. It runs on the
same machinery as the generic MCP connector ([`gatekeeper-mcp`](../gatekeeper-mcp/README.md),
[`mcp-shared`](../mcp-shared)), pointed at one fixed endpoint.

## How it differs from the MCP connector

- **Fixed endpoint.** Connecting goes straight to HubSpot's sign-in. The account records the
  endpoint with `provenance: "deployment"`, so HubSpot's own reported name never replaces
  "HubSpot" in prompts.
- **A preregistered client.** HubSpot offers no dynamic client registration, so every account
  signs in with the client the deployment creates in HubSpot (Development → MCP Connectors) and
  lists in the `MCP_OAUTH_CLIENTS` secret. Each user still signs in as themselves and acts with
  their own HubSpot permissions; no connection is shared between users.
- **View-only.** Every grant names HubSpot's read-only tools (those whose `readOnlyHint` is
  `true`), never the whole server, so the shared scope check refuses every other tool. A tool
  HubSpot leaves unmarked counts as a write. "All read-only tools" is resolved when the connection
  is made; read tools HubSpot adds later arrive with the next connection, which a pinned connection
  makes for every new chat. For HubSpot writes, use the generic MCP connector, which queues every
  write for approval.

- **Knows who is signed in.** A binding's TypeScript types, which the agent reads when it describes
  the binding, start by telling it which HubSpot user and owner
  the connection acts as, read from HubSpot's `get_user_details` (kept on the account for a day, and
  dropped when the account reconnects), so "my meetings" or "my deals" filter by that owner. It
  also tells the agent never to infer the user from record attribution ("App … for User …"), which
  names whoever ran an earlier agent session. When the lookup fails, the description asks the
  agent to call `get_user_details` itself.

## Configuration

| Variable | Meaning |
| --- | --- |
| `BASE_URL` | Public base URL of this Worker. HubSpot's connector must list `<BASE_URL>/oauth` as a redirect URL. |
| `MCP_OAUTH_CLIENTS` | **Secret**, required. `{"mcp.hubspot.com":{"clientId":"…","clientSecret":"…"}}`, the same format the MCP connector reads. Never logged or stored. |
| `MCP_CLIENT_NAME` | Client name sent in `initialize`. |
| `MCP_ALLOW_INSECURE` | Pinned to `"false"`; HubSpot is always https. |

## Sharing

As for the MCP connector: a binding is private to the user who connected it. Being able to sign in
to HubSpot is no evidence of being allowed to see what someone else read with their own HubSpot
permissions, so `verifyObserverAccess` admits no observer.

## Build & test

`pnpm --filter @gadgets/hubspot-gatekeeper test:run` after building the configurator frame
(`pnpm exec vp run -F @gadgets/hubspot-gatekeeper build`).
