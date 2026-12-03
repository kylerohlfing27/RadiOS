// Project-specific Env/ctx.exports augmentation for Wrangler's generated types.

declare namespace Cloudflare {
  interface Env {
    BASE_URL?: string;
    MCP_ALLOW_INSECURE?: string;
    MCP_CLIENT_NAME?: string;
    /** Secret: OAuth clients registered ahead of time, by server host (see mcp-shared). */
    MCP_OAUTH_CLIENTS?: string;
  }

  interface GlobalProps {
    mainModule: typeof import("./hubspot.js");
    durableNamespaces: "McpAccount" | "McpGatekeeperImpl";
  }
}

interface Env extends Cloudflare.Env {}
