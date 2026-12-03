// Admin-only gatekeepers (ADMIN_ONLY_GATEKEEPERS): connectors only deployment admins may use. To
// everyone else they are withheld exactly as an admin-disabled one is; these tests drive the grant
// chokepoint (getGatekeeperClassFor) and the account listing with a fake connected account.
//
// Runs against a real UserDurableObject (the TEST_USER binding) whose env is replaced per test.

import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { adminOnlyGatekeepers } from "../src/auth/config.js";
import { ADMIN_CONFIG_KEY } from "../src/storage-schema/blueprints-kv.js";
import type { UserStorage } from "../src/storage-schema/user-storage.js";
import type { UserDurableObject } from "../src/user.js";
import "./test-worker.js";

declare module "cloudflare:workers" {
  interface ProvidedEnv {
    TEST_USER: DurableObjectNamespace<UserDurableObject>;
  }
}

const ADMIN = "admin@example.test";
const MEMBER = "member@example.test";
const MCP_URL = "https://mcp.example.test/";

type Internals = { env: Cloudflare.Env; storage: UserStorage };

let counter = 0;

// A user signed in as `profileId`, with one connected MCP account (id 1), on a deployment whose
// admins are ADMIN, that reserves `adminOnly` for them, and whose admin config disables `disabled`.
async function asUser(
    profileId: string, adminOnly: unknown, fn: (user: UserDurableObject) => Promise<void>,
    disabled: string[] = []): Promise<void> {
  let stub = env.TEST_USER.getByName(`admin-only-${++counter}`);
  await runInDurableObject(stub, async (user: UserDurableObject) => {
    let internals = user as unknown as Internals;
    internals.env = {
      ...env,
      ADMINS: JSON.stringify([ADMIN]),
      ...(adminOnly === undefined ? {} : { ADMIN_ONLY_GATEKEEPERS: adminOnly }),
      BLUEPRINTS: {
        get: async (key: string) =>
          key === ADMIN_CONFIG_KEY ? JSON.stringify({ disabledGatekeepers: disabled }) : null,
      },
    } as unknown as Cloudflare.Env;
    internals.storage.profile.put({ type: "user", id: profileId, name: profileId });
    // A real account is an RPC stub, which storage can't hold: hand the grant path a fake one.
    let record = {
      id: 1, vendorId: "mcp", description: { title: "MCP" },
      account: {
        getGatekeeperClassFor: async () =>
          ({ class: {}, resource: { id: "https-server", urlPattern: "https://*", title: "Any MCP server" } }),
      },
    };
    Object.assign(internals.storage.connectedAccounts, { get: (id: number) => id === 1 ? record : undefined });
    await fn(user);
  });
}

describe("admin-only gatekeepers", () => {
  it("lets an admin grant an admin-only gatekeeper", async () => {
    await asUser(ADMIN, ["MCP"], async (user) => {
      await expect(user.getGatekeeperClassFor(1, MCP_URL)).resolves.toMatchObject({ vendorId: "mcp" });
    });
  });

  it("refuses everyone else, as if an admin had disabled it", async () => {
    await asUser(MEMBER, JSON.stringify(["mcp"]), async (user) => {
      await expect(user.getGatekeeperClassFor(1, MCP_URL)).rejects.toThrow(/disabled on this deployment/);
    });
  });

  it("leaves every gatekeeper alone when nothing is reserved", async () => {
    await asUser(MEMBER, undefined, async (user) => {
      await expect(user.getGatekeeperClassFor(1, MCP_URL)).resolves.toMatchObject({ vendorId: "mcp" });
    });
  });

  it("only reserves the gatekeepers it lists", async () => {
    await asUser(MEMBER, ["mcpportal"], async (user) => {
      await expect(user.getGatekeeperClassFor(1, MCP_URL)).resolves.toMatchObject({ vendorId: "mcp" });
    });
  });

  it("still lets an admin's disabling apply to admins", async () => {
    await asUser(ADMIN, ["mcp"], async (user) => {
      await expect(user.getGatekeeperClassFor(1, MCP_URL)).rejects.toThrow(/disabled on this deployment/);
    }, ["mcp"]);
  });
});

// ADMIN_ONLY_GATEKEEPERS as the backend reads it.
function read(value: unknown): string[] {
  return [...adminOnlyGatekeepers({ ADMIN_ONLY_GATEKEEPERS: value } as never)];
}

describe("adminOnlyGatekeepers", () => {
  it("reads a JSON array or its string form, lowercased, and nothing when unset", () => {
    expect(read(["MCP", "mcpportal"])).toEqual(["mcp", "mcpportal"]);
    expect(read('["Mcp"]')).toEqual(["mcp"]);
    expect(read(undefined)).toEqual([]);
  });

  it("refuses anything but an array of ids", () => {
    expect(() => read('"mcp"')).toThrow(/array of gatekeeper ids/);
    expect(() => read([1])).toThrow(/array of gatekeeper ids/);
  });
});
