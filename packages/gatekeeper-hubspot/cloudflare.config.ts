import {
  DEFAULT_GATEKEEPER_WRANGLER, OBSERVABILITY, bindings, defineGadgetsWorker,
  type DurableObjectMigration,
} from "@gadgets/scripts/worker-config";

export default defineGadgetsWorker({
  name: "gatekeeper-hubspot",
  entrypoint: ".wrangler/validate/src/hubspot.ts",

  // The endpoint is fixed (https://mcp.hubspot.com/), but the OAuth chain discovered from it is not,
  // so the same post-DNS SSRF boundary as the generic MCP connector applies. See gatekeeper-mcp.
  compatibilityFlags: ["allow_irrevocable_stub_storage", "global_fetch_strictly_public"],

  env: {
    // Read by the shared MCP fetch options; HubSpot is always https, so this stays off.
    MCP_ALLOW_INSECURE: bindings.text("false"),
  },

  observability: OBSERVABILITY,
});

export const wrangler = DEFAULT_GATEKEEPER_WRANGLER;

export const migrations: DurableObjectMigration[] = [
  { tag: "v0", new_sqlite_classes: ["McpAccount", "McpGatekeeperImpl"] },
];
