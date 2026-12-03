import type { SupportedResource } from "@gadgets/workshop-shared/gatekeeper";

/** HubSpot's remote MCP server. The connector serves this endpoint and no other. */
export const HUBSPOT_ENDPOINT = "https://mcp.hubspot.com/";

/** The one resource: HubSpot, through its read-only tools. */
export const HUBSPOT_RESOURCE: SupportedResource = {
  id: "hubspot",
  urlPattern: "https://mcp.hubspot.com/*",
  title: "HubSpot (read-only)",
  description: "Search and read your HubSpot CRM, marketing and content as yourself. " +
    "Tools that create, change or delete in HubSpot are not available.",
};
