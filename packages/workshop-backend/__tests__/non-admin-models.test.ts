// NON_ADMIN_MODELS: the only models users who are not deployment admins (ADMINS) may list or run.
// Admins keep every model. Runs against a real UserDurableObject whose env is replaced per test.

import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { serializeAdminConfig } from "../src/admin-config.js";
import { nonAdminModels } from "../src/auth/config.js";
import { DEFAULT_ADMIN_CONFIG } from "../src/storage-schema/admin-settings-storage.js";
import type { UserStorage } from "../src/storage-schema/user-storage.js";
import type { UserDurableObject } from "../src/user.js";

declare module "cloudflare:workers" {
  interface ProvidedEnv {
    TEST_USER: DurableObjectNamespace<UserDurableObject>;
  }
}

const ADMIN = "admin@example.test";
const MEMBER = "member@example.test";
const ALLOWED = "claude-haiku-5-5";
const OTHER = "claude-opus-5-5";

let counter = 0;

// A gateway deployment (Anthropic models) whose admins are ADMIN, limiting everyone else to
// `limit`, with `profileId` signed in.
function asUser(profileId: string, limit: unknown, f: (user: UserDurableObject) => Promise<void>) {
  const stub = env.TEST_USER.getByName(`non-admin-models-${++counter}`);
  return runInDurableObject(stub, async (user: UserDurableObject) => {
    const impl = user as unknown as { env: Cloudflare.Env; storage: UserStorage };
    impl.env = {
      ...impl.env,
      ADMINS: JSON.stringify([ADMIN]),
      ...(limit === undefined ? {} : { NON_ADMIN_MODELS: limit }),
      CF_AI_GATEWAY: "platform-gateway",
      CF_AI_GATEWAY_ACCOUNT_ID: "account-id",
      CF_AI_GATEWAY_API_TOKEN: "gateway-token",
      CF_AI_GATEWAY_PROVIDERS: "anthropic",
      BLUEPRINTS: { get: async () => serializeAdminConfig(DEFAULT_ADMIN_CONFIG) } as unknown as KVNamespace,
    } as Cloudflare.Env;
    impl.storage.profile.put({ type: "user", id: profileId, name: profileId });
    await f(user);
  });
}

const listed = async (user: UserDurableObject) => (await user.listModels()).map(model => model.id);

describe("NON_ADMIN_MODELS", () => {
  it("offers and runs only the listed models for a user who is not an admin", () =>
    asUser(MEMBER, [ALLOWED], async user => {
      expect(await listed(user)).toEqual([ALLOWED]);
      expect((await user.getChatContext(ALLOWED)).aiModel?.profile.id).toBe(ALLOWED);
      await expect(user.getChatContext(OTHER)).rejects.toThrow(/available to administrators only/);
      await expect(user.setPreferredModel(OTHER)).rejects.toThrow(`No such model: ${OTHER}`);
    }));

  it("refuses an existing chat's model it no longer offers, and offers the allowed one to switch to", () =>
    asUser(MEMBER, JSON.stringify([ALLOWED]), async user => {
      // A chat begun on OTHER keeps naming it; its next turn is refused until the user switches.
      await expect(user.getChatContext(OTHER)).rejects.toThrow(/Switch this chat to a model you can use/);
      expect((await user.listModels())[0]?.id).toBe(ALLOWED);
    }));

  it("keeps quick tasks off a chosen model the user may not run", () =>
    asUser(MEMBER, [ALLOWED], async user => {
      (user as unknown as { storage: UserStorage }).storage.quickModel.put(OTHER);
      expect(await user.getQuickModel()).toBeNull();
    }));

  it("leaves admins every model", () =>
    asUser(ADMIN, [ALLOWED], async user => {
      expect(await listed(user)).toContain(OTHER);
      expect((await user.getChatContext(OTHER)).aiModel?.profile.id).toBe(OTHER);
    }));

  it("limits nobody when unset", () =>
    asUser(MEMBER, undefined, async user => {
      expect(await listed(user)).toContain(OTHER);
      expect((await user.getChatContext(OTHER)).aiModel?.profile.id).toBe(OTHER);
    }));
});

// NON_ADMIN_MODELS as the backend reads it.
function read(value: unknown): string[] | undefined {
  const set = nonAdminModels({ NON_ADMIN_MODELS: value } as never);
  return set && [...set];
}

describe("nonAdminModels", () => {
  it("reads a JSON array or its string form, and nothing when unset", () => {
    expect(read(["cloudflare/auto"])).toEqual(["cloudflare/auto"]);
    expect(read('["cloudflare/auto"]')).toEqual(["cloudflare/auto"]);
    expect(read(undefined)).toBeUndefined();
  });

  it("refuses anything but an array of model IDs", () => {
    expect(() => read('"cloudflare/auto"')).toThrow(/array of model IDs/);
    expect(() => read([1])).toThrow(/array of model IDs/);
  });
});
