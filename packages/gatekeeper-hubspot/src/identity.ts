// Who a HubSpot connection is signed in as, from HubSpot's own get_user_details tool, so an agent
// asked about "my" meetings, deals or tasks filters by the right owner instead of guessing. HubSpot
// stamps records with whoever ran an earlier agent session ("App ... for User 92957899"); that names
// the creator of a record, not the person asking, and must never be read as the user.

import type { McpToolCallResult } from "@gadgets/mcp-shared/client";

/** The signed-in HubSpot user, as far as get_user_details reports it. */
export type HubSpotIdentity = {
  userId?: string;
  ownerId?: string;
  name?: string;
  email?: string;
};

/** The tool that reports the signed-in user, and the section of its answer that names them. */
export const USER_DETAILS_TOOL = "get_user_details";
export const USER_DETAILS_ARGS = { include: ["USER_INFORMATION"] };

// The first value under any of `keys` (compared without case), searching nested objects
// breadth-first, so the answer's exact nesting doesn't matter.
function findValue(root: unknown, keys: string[]): unknown {
  const wanted = new Set(keys.map((key) => key.toLowerCase()));
  const queue: unknown[] = [root];
  for (let seen = 0; queue.length > 0 && seen < 500; seen++) {
    const node = queue.shift();
    if (!node || typeof node !== "object") continue;
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (wanted.has(key.toLowerCase()) && value !== null && value !== undefined && value !== "" &&
          typeof value !== "object") {
        return value;
      }
    }
    for (const value of Object.values(node as Record<string, unknown>)) {
      if (value && typeof value === "object") queue.push(value);
    }
  }
  return undefined;
}

const text = (value: unknown): string | undefined =>
  typeof value === "string" || typeof value === "number" ? String(value).trim() || undefined : undefined;

/** Reads the signed-in user out of a get_user_details answer; null when it names no one. */
export function parseUserDetails(result: McpToolCallResult): HubSpotIdentity | null {
  if (result.isError) return null;
  let body: unknown = result.structuredContent;
  if (body === undefined) {
    const first = result.content?.find((block) => block.type === "text");
    if (!first || first.type !== "text") return null;
    try {
      body = JSON.parse(first.text);
    } catch {
      return null;
    }
  }
  const first = text(findValue(body, ["firstName"]));
  const last = text(findValue(body, ["lastName"]));
  const identity: HubSpotIdentity = {
    userId: text(findValue(body, ["userId", "user_id"])),
    ownerId: text(findValue(body, ["ownerId", "owner_id", "hubspot_owner_id"])),
    name: text(findValue(body, ["fullName", "name"])) ?? ([first, last].filter(Boolean).join(" ") || undefined),
    email: text(findValue(body, ["email"])),
  };
  return identity.userId || identity.ownerId || identity.email ? identity : null;
}

/**
 * identityGuidance as a block of line comments, put first in the binding's TypeScript types: the part
 * of a binding the agent reads when it describes one (see describeGatekeeper in the Workshop).
 */
export function identityTypesComment(identity: HubSpotIdentity | null): string {
  const words = identityGuidance(identity).replace(/[\r\n\u2028\u2029]+/g, " ").split(" ");
  const lines: string[] = [];
  let line = "//";
  for (const word of words) {
    if (line.length + word.length + 1 > 100 && line !== "//") {
      lines.push(line);
      line = "//";
    }
    line += ` ${word}`;
  }
  lines.push(line);
  return ["// ---------------------------------------------------------------------------",
    "// Who this HubSpot connection is signed in as:", ...lines, ""].join("\n");
}

/**
 * What the agent is told about who the connection acts as, for the binding's types: the user
 * and owner IDs to use for "me", or, when they couldn't be read, to ask get_user_details. Either way,
 * never to infer the user from record attribution.
 */
export function identityGuidance(identity: HubSpotIdentity | null): string {
  const never = "Never infer who the user is from record metadata such as creator attribution " +
    "(\"App ... for User ...\"): that names whoever ran an earlier session, not the person asking.";
  if (!identity) {
    return `Before filtering by the user ("my meetings", "my deals"), call ${USER_DETAILS_TOOL} ` +
      `(include USER_INFORMATION) to learn who is signed in, and use its owner ID. ${never}`;
  }
  const who = [identity.name, identity.email && `<${identity.email}>`].filter(Boolean).join(" ") || "the user";
  const ids = [identity.userId && `user ID ${identity.userId}`, identity.ownerId && `owner ID ${identity.ownerId}`]
    .filter(Boolean).join(", ");
  const me = identity.ownerId
    ? `When the user says "me", "my" or "I", it means HubSpot owner ID ${identity.ownerId}` +
      " (match it against owners, assignees and meeting attendees)."
    : `When the user says "me", "my" or "I", call ${USER_DETAILS_TOOL} for their owner ID.`;
  return `This connection is signed in as ${who}${ids ? ` (HubSpot ${ids})` : ""}. ${me} ${never}`;
}
