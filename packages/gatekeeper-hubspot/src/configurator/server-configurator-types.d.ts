// Types shared between the HubSpot resource configurator UI module (which runs in a sandboxed
// iframe) and the `RpcTarget` that serves it from the gatekeeper Worker.

import type { ConfiguratorUIOption } from "@gadgets/configurator-ui";

/** Values collected by the configurator and turned into a resource URL. */
export type HubSpotConfiguratorValues = {
  /**
   * `"all"` grants every tool HubSpot marks read-only when the connection is made. `"choose"`
   * pins the grant to `tools`, which can only be read-only tools.
   */
  mode?: string | null;
  /** Comma-separated, URI-encoded tool names the connection may call when `mode` is `"choose"`. */
  tools?: string | null;
};

/** Capability the configurator iframe is given, to describe the account's HubSpot connection. */
export interface HubSpotConfiguratorRpc {
  /** HubSpot's MCP endpoint URL, which the chosen scope is appended to. */
  getEndpoint(): Promise<string>;

  /** HubSpot's read-only tools: the only ones this connector grants. */
  listToolOptions(): Promise<ConfiguratorUIOption[]>;
}
