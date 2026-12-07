// SINGLE_ACCOUNT_GATEKEEPERS: vendors a user may hold only one account of with valid credentials.
// Connecting a second is refused while one is valid; once it has expired, connecting is allowed
// (and reconnecting it is unaffected). Runs against a real UserDurableObject.

import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import type { GatekeeperUser } from "@gadgets/workshop-shared/gatekeeper";
import { singleAccountGatekeepers } from "../src/auth/config.js";
import type { UserDurableObject } from "../src/user.js";
import type { FakeGatekeeperAccount } from "./test-worker.js";
import "./test-worker.js";

declare module "cloudflare:workers" {
  interface ProvidedEnv {
    TEST_USER: DurableObjectNamespace<UserDurableObject>;
  }
}

type Internals = UserDurableObject & {
  env: Cloudflare.Env;
  vendors: Map<string, unknown>;
  storage: {
    connectedAccounts: { get(id: number): unknown; put(record: unknown): void };
    nextAccountId: { put(n: number): void };
  };
  ctx: DurableObjectState & {
    exports: { FakeGatekeeperAccount(o: { props: { name: string } }): Fetcher<FakeGatekeeperAccount> };
  };
};

let counter = 0;

// A user whose deployment lists `single`, with a HubSpot vendor that would start a sign-in, and an
// existing HubSpot account (id 0) whose credentials are expired when `expired`.
function withUser(single: unknown, expired: boolean, f: (user: Internals) => Promise<void>) {
  const stub = env.TEST_USER.getByName(`single-account-${++counter}`);
  return runInDurableObject(stub, async (instance: UserDurableObject) => {
    const user = instance as Internals;
    user.env = {
      ...user.env,
      ...(single === undefined ? {} : { SINGLE_ACCOUNT_GATEKEEPERS: single }),
      BLUEPRINTS: { get: async () => null } as unknown as KVNamespace,
    } as Cloudflare.Env;
    user.vendors = new Map([["hubspot", {
      describe: async () => ({ displayName: "HubSpot", url: "https://hubspot.com" }),
      getSupportedResources: async () => [],
      connectAccount: async () => ({ url: "https://app.hubspot.com/oauth" }),
    }]]);
    user.storage.nextAccountId.put(1);
    user.storage.connectedAccounts.put({
      id: 0, vendorId: "hubspot", account: account(user, "first"),
      description: { displayName: "first", uniqueName: "first" }, credentialsExpired: expired,
    });
    await f(user);
  });
}

function account(user: Internals, name: string): Fetcher<GatekeeperUser> {
  return user.ctx.exports.FakeGatekeeperAccount({ props: { name } }) as unknown as Fetcher<GatekeeperUser>;
}

describe("single-account gatekeepers", () => {
  it("refuses to start a second sign-in while one account is valid", () =>
    withUser(["HubSpot"], false, async user => {
      await expect(user.connectAccount("hubspot")).rejects.toThrow(/already connected to HubSpot/);
    }));

  it("allows signing in again once the account has expired", () =>
    withUser(["hubspot"], true, async user => {
      await expect(user.connectAccount("hubspot")).resolves.toMatchObject({ url: "https://app.hubspot.com/oauth" });
    }));

  it("leaves vendors it doesn't list alone", () =>
    withUser(["microsoft"], false, async user => {
      await expect(user.connectAccount("hubspot")).resolves.toMatchObject({ url: "https://app.hubspot.com/oauth" });
    }));

  it("discards, and revokes, a second account whose sign-in finishes after the first", () =>
    withUser(JSON.stringify(["hubspot"]), false, async user => {
      const late = user.ctx.exports.FakeGatekeeperAccount({ props: { name: "late-second" } });
      await user.putConnectedAccount({
        id: 1, vendorId: "hubspot", account: late as unknown as Fetcher<GatekeeperUser>,
        description: { displayName: "second", uniqueName: "second" },
      });
      expect(user.storage.connectedAccounts.get(1)).toBeUndefined();
      expect(await late.calls()).toEqual(["revoke"]);
    }));
});

describe("singleAccountGatekeepers", () => {
  it("reads a JSON array or its string form, lowercased, and nothing when unset", () => {
    expect([...singleAccountGatekeepers({ SINGLE_ACCOUNT_GATEKEEPERS: ["HubSpot"] } as never)]).toEqual(["hubspot"]);
    expect([...singleAccountGatekeepers({ SINGLE_ACCOUNT_GATEKEEPERS: '["microsoft"]' } as never)]).toEqual(["microsoft"]);
    expect([...singleAccountGatekeepers({} as never)]).toEqual([]);
    expect(() => singleAccountGatekeepers({ SINGLE_ACCOUNT_GATEKEEPERS: '"hubspot"' } as never))
      .toThrow(/array of gatekeeper ids/);
  });
});
