import { describe, expect, it } from "vitest";
import { matchesResourceUrlPattern } from "@gadgets/workshop-shared/gatekeeper";

import { HUBSPOT_ENDPOINT, HUBSPOT_RESOURCE } from "../src/resources.js";

describe("HUBSPOT_RESOURCE", () => {
  it("covers HubSpot's endpoint and any tool scope on it", () => {
    expect(matchesResourceUrlPattern(HUBSPOT_RESOURCE.urlPattern, HUBSPOT_ENDPOINT)).toBe(true);
    expect(matchesResourceUrlPattern(HUBSPOT_RESOURCE.urlPattern, `${HUBSPOT_ENDPOINT}#tool=get_properties`)).toBe(true);
  });

  it("covers no other server", () => {
    expect(matchesResourceUrlPattern(HUBSPOT_RESOURCE.urlPattern, "https://mcp.example.com/")).toBe(false);
    expect(matchesResourceUrlPattern(HUBSPOT_RESOURCE.urlPattern, "https://mcp.hubspot.com.evil.example/")).toBe(false);
  });
});
