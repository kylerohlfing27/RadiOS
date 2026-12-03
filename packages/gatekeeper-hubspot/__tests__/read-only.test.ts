import { describe, expect, it } from "vitest";
import type { McpTool } from "@gadgets/mcp-shared/client";

import { readOnlyScopeTools, readOnlyToolNames } from "../src/read-only.js";

const tool = (name: string, readOnlyHint?: boolean): McpTool =>
  ({ name, ...(readOnlyHint === undefined ? {} : { annotations: { readOnlyHint } }) }) as McpTool;

// A catalog in HubSpot's shape: searches and reads marked read-only, writes marked or left unmarked.
const CATALOG = [
  tool("search_crm_objects", true),
  tool("get_crm_objects", true),
  tool("manage_crm_objects", false),
  tool("manage_segment"),
  tool("get_properties", true),
];

describe("readOnlyToolNames", () => {
  it("keeps only the tools HubSpot declares read-only, in catalog order", () => {
    expect(readOnlyToolNames(CATALOG)).toEqual(["search_crm_objects", "get_crm_objects", "get_properties"]);
  });
});

describe("readOnlyScopeTools", () => {
  it("grants every read-only tool when the user chose all of them", () => {
    expect(readOnlyScopeTools(CATALOG, undefined)).toEqual(["search_crm_objects", "get_crm_objects", "get_properties"]);
  });

  it("grants exactly the read-only tools the user chose, once each", () => {
    expect(readOnlyScopeTools(CATALOG, ["get_properties", "get_properties"])).toEqual(["get_properties"]);
  });

  it("refuses a grant naming a write, whether HubSpot marked it as one or said nothing", () => {
    expect(() => readOnlyScopeTools(CATALOG, ["get_crm_objects", "manage_crm_objects"]))
      .toThrow(/view-only.*manage_crm_objects/);
    expect(() => readOnlyScopeTools(CATALOG, ["manage_segment"])).toThrow(/manage_segment/);
  });

  it("refuses a tool HubSpot doesn't offer", () => {
    expect(() => readOnlyScopeTools(CATALOG, ["delete_everything"])).toThrow(/delete_everything/);
  });

  it("refuses to connect when HubSpot offers no read-only tool, rather than granting nothing", () => {
    expect(() => readOnlyScopeTools([tool("manage_crm_objects", false)], undefined)).toThrow(/no read-only tools/);
  });
});
