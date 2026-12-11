import { describe, expect, it } from "vitest";
import { identityGuidance, identityTypesComment, parseUserDetails } from "../src/identity.js";

const textResult = (body: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(body) }] });

describe("parseUserDetails", () => {
  it("reads the user, owner, name and email wherever get_user_details nests them", () => {
    expect(parseUserDetails(textResult({
      userId: 111, hubId: 999,
      userInformation: { ownerId: "222", firstName: "Kyle", lastName: "Rohlfing", email: "kyle@example.com" },
    }))).toEqual({ userId: "111", ownerId: "222", name: "Kyle Rohlfing", email: "kyle@example.com" });
  });

  it("reads structured content too", () => {
    expect(parseUserDetails({ content: [], structuredContent: { user: { userId: 5, email: "a@b.c" } } }))
      .toEqual({ userId: "5", email: "a@b.c" });
  });

  it("names no one for an error, unparseable text, or an answer without IDs", () => {
    expect(parseUserDetails({ isError: true, content: [{ type: "text", text: "{\"userId\":1}" }] })).toBeNull();
    expect(parseUserDetails({ content: [{ type: "text", text: "not json" }] })).toBeNull();
    expect(parseUserDetails(textResult({ hubId: 999 }))).toBeNull();
  });
});

describe("identityGuidance", () => {
  it("tells the agent who \"me\" is, and never to guess from record attribution", () => {
    const text = identityGuidance({ userId: "111", ownerId: "222", name: "Kyle Rohlfing", email: "kyle@example.com" });
    expect(text).toContain("signed in as Kyle Rohlfing <kyle@example.com> (HubSpot user ID 111, owner ID 222)");
    expect(text).toContain("HubSpot owner ID 222");
    expect(text).toContain("Never infer who the user is");
  });

  it("tells the agent to look the user up when the connection couldn't", () => {
    const text = identityGuidance(null);
    expect(text).toContain("call get_user_details");
    expect(text).toContain("Never infer who the user is");
  });
});

describe("identityTypesComment", () => {
  it("puts the guidance in line comments the agent reads with the binding's types", () => {
    const comment = identityTypesComment({ ownerId: "222", name: "Kyle Rohlfing", email: "kyle@example.com" });
    const lines = comment.trimEnd().split("\n");
    expect(lines.every((line) => line.startsWith("//"))).toBe(true);
    expect(lines.every((line) => line.length <= 110)).toBe(true);
    expect(comment.replace(/\n\/\/ ?/g, " ")).toContain("HubSpot owner ID 222");
  });
});
