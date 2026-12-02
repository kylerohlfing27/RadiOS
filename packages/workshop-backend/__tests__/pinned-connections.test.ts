// Pinned connections (AuthenticatedApi.pinConnection and friends): resources a user pins so the home
// page attaches them to every chat it starts. Pinning goes through getGatekeeperClassFor(), the
// same checks as connecting by hand, so these tests replace it on the instance rather than standing
// up a vendor; a fake account record is all listing needs.
//
// Runs against a real UserDurableObject (the TEST_USER binding).

import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import type { UserDurableObject } from "../src/user.js";
import type { UserStorage } from "../src/storage-schema/user-storage.js";
import "./test-worker.js";

declare module "cloudflare:workers" {
  interface ProvidedEnv {
    TEST_USER: DurableObjectNamespace<UserDurableObject>;
  }
}

const CALENDAR = "https://outlook.office.com/calendar/?access=schedule";
const MAILBOX = "https://outlook.office.com/mail/?access=read";

let counter = 0;

// A user with connected accounts `accountIds`, whose getGatekeeperClassFor() accepts any URL of
// those accounts as Microsoft's, and refuses anything else as connecting would.
async function withUser(
    accountIds: number[], fn: (user: UserDurableObject, storage: UserStorage) => Promise<void>): Promise<void> {
  let stub = env.TEST_USER.getByName(`pinned-connections-${++counter}`);
  await runInDurableObject(stub, async (user: UserDurableObject) => {
    let storage = (user as unknown as { storage: UserStorage }).storage;
    for (let id of accountIds) {
      storage.connectedAccounts.put({
        id, account: {} as never, description: { title: `Account ${id}` } as never, vendorId: "microsoft",
      });
    }
    Object.assign(user, {
      getGatekeeperClassFor: async (accountId: number, url: string) => {
        if (!storage.connectedAccounts.get(accountId)) throw new Error("No such account.");
        if (url.includes("disabled")) throw new Error("This resource is disabled on this deployment.");
        return { class: {}, vendorId: "microsoft", typeUrlPattern: "https://outlook.office.com/*" };
      },
    });
    await fn(user, storage);
  });
}

describe("pinned connections", () => {
  it("pins a connected account's resource, records its vendor, and lists pins in order", async () => {
    await withUser([3], async (user) => {
      let calendar = await user.pinConnection(3, CALENDAR, "  All your calendars  ");
      let mailbox = await user.pinConnection(3, MAILBOX, "Outlook");
      expect(calendar).toMatchObject({ accountId: 3, vendorId: "microsoft", resourceUrl: CALENDAR, title: "All your calendars" });
      expect(user.listPinnedConnections().map(pin => pin.id)).toEqual([calendar.id, mailbox.id]);
    });
  });

  it("refuses what connecting would refuse, and pins nothing", async () => {
    await withUser([3], async (user) => {
      await expect(user.pinConnection(4, CALENDAR, "Not mine")).rejects.toThrow("No such account.");
      await expect(user.pinConnection(3, "https://outlook.office.com/disabled", "Off")).rejects.toThrow(/disabled/);
      expect(user.listPinnedConnections()).toEqual([]);
    });
  });

  it("replaces a pin of the same account and URL rather than duplicating it", async () => {
    await withUser([3], async (user) => {
      let first = await user.pinConnection(3, CALENDAR, "Calendars");
      let again = await user.pinConnection(3, CALENDAR, "Calendars, renamed");
      expect(user.listPinnedConnections()).toEqual([again]);
      expect(again.id).not.toBe(first.id);
    });
  });

  it("unpins by ID, leaving the rest", async () => {
    await withUser([3], async (user) => {
      let calendar = await user.pinConnection(3, CALENDAR, "Calendars");
      let mailbox = await user.pinConnection(3, MAILBOX, "Mail");
      await user.unpinConnection(calendar.id);
      await user.unpinConnection("no-such-pin");
      expect(user.listPinnedConnections()).toEqual([mailbox]);
    });
  });

  it("leaves out pins whose account is no longer connected", async () => {
    await withUser([3, 5], async (user, storage) => {
      await user.pinConnection(3, CALENDAR, "Calendars");
      let other = await user.pinConnection(5, MAILBOX, "Mail");
      storage.connectedAccounts.delete(3);
      expect(user.listPinnedConnections()).toEqual([other]);
    });
  });

  it("caps how many connections can be pinned", async () => {
    await withUser([3], async (user) => {
      for (let n = 0; n < 10; n++) await user.pinConnection(3, `${CALENDAR}&n=${n}`, `Pin ${n}`);
      await expect(user.pinConnection(3, MAILBOX, "One too many")).rejects.toThrow(/at most 10/);
      // Re-pinning one already pinned replaces it, so it is not one too many.
      await expect(user.pinConnection(3, `${CALENDAR}&n=0`, "Again")).resolves.toMatchObject({ title: "Again" });
    });
  });
});
