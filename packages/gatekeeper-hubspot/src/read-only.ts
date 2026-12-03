// HubSpot through RadiOS is view-only: a grant always names HubSpot's read-only tools, never the
// whole server, so the shared scope check refuses every other tool, including any HubSpot adds
// later. `readOnlyHint` is HubSpot's own word for which tools only read; a tool it doesn't mark is
// treated as a write and is never granted here.

import { classifyTool, type ServerTrust } from "@gadgets/mcp-shared/tools";
import type { McpTool } from "@gadgets/mcp-shared/client";

/** HubSpot's endpoint chose nobody's annotations for auto-approval, as for any user-run server. */
export const TRUST: ServerTrust = "byo";

/** The names of the tools in `tools` that HubSpot declares read-only, in catalog order. */
export function readOnlyToolNames(tools: readonly McpTool[]): string[] {
  return tools.filter(tool => classifyTool(tool, TRUST).mode === "read").map(tool => tool.name);
}

/**
 * The tools a grant may name: every read-only tool when `requested` is undefined (the configurator's
 * "all read-only tools"), else exactly `requested`, each of which must be read-only.
 *
 * @throws When the server offers no read-only tool, or `requested` names one that isn't read-only.
 */
export function readOnlyScopeTools(tools: readonly McpTool[], requested: readonly string[] | undefined): string[] {
  const readOnly = readOnlyToolNames(tools);
  if (readOnly.length === 0) {
    throw new Error("HubSpot offers no read-only tools to connect. RadiOS connects HubSpot view-only.");
  }
  if (requested === undefined) return readOnly;
  const allowed = new Set(readOnly);
  const refused = requested.filter(name => !allowed.has(name));
  if (refused.length > 0) {
    throw new Error(`RadiOS connects HubSpot view-only, so these tools can't be granted: ${refused.join(", ")}.`);
  }
  return [...new Set(requested)];
}
