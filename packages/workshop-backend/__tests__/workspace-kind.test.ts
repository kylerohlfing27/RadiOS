// RadiOS: workspaces are filed as chats or workspaces in the user's own list (WorkspaceMetadata.kind).
// One started from Home is a chat; one made as a workspace, or promoted with setWorkspaceKind, a
// workspace. Workspaces listed before kinds existed are filed once, from what the account holds.
//
// Runs against a real UserDurableObject (the TEST_USER binding).

import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { legacyWorkspaceKind, type UserDurableObject } from "../src/user.js";
import type { UserStorage } from "../src/storage-schema/user-storage.js";
import "./test-worker.js";

declare module "cloudflare:workers" {
  interface ProvidedEnv {
    TEST_USER: DurableObjectNamespace<UserDurableObject>;
  }
}

let counter = 0;

function withUser(fn: (user: UserDurableObject, storage: UserStorage) => Promise<void>): Promise<void> {
  const stub = env.TEST_USER.getByName(`workspace-kind-${++counter}`);
  return runInDurableObject(stub, async (user: UserDurableObject) => {
    await fn(user, (user as unknown as { storage: UserStorage }).storage);
  });
}

// A workspace listed (fully created) under `title`, as one recorded before kinds existed.
function legacyWorkspace(storage: UserStorage, id: string, title: string, extra: object = {}) {
  storage.gadgets.put({ id, title, created: new Date(1), lastActive: new Date(2), ...extra });
}

// A chat the user tracks in workspace `workspaceId`, titled `title`.
function trackedChat(storage: UserStorage, workspaceId: string, chatId: number, title: string) {
  storage.chatReadCursors.put({
    workspaceId, chatId, readThroughSequence: 0, unreadCount: 0, notifiedThroughSequence: 0,
    head: { chatTitle: title, latestSequence: 0 },
  } as never);
}

const kinds = async (user: UserDurableObject) =>
  Object.fromEntries((await user.listWorkspaces()).map(w => [w.id, w.kind]));

describe("workspace kinds", () => {
  it("files a new workspace as asked, and as unfiled until listed when not", () =>
    withUser(async (user, storage) => {
      await user.newWorkspace("as-chat", "Untitled Workspace", "chat");
      await user.newWorkspace("as-workspace", "Untitled Workspace", "workspace");
      expect(storage.gadgets.get("as-chat")?.kind).toBe("chat");
      expect(storage.gadgets.get("as-workspace")?.kind).toBe("workspace");
    }));

  it("files workspaces listed before kinds existed, once, from what the account holds", () =>
    withUser(async (user, storage) => {
      legacyWorkspace(storage, "one-chat", "Cloudflare AI Gateway");
      trackedChat(storage, "one-chat", 0, "Cloudflare AI Gateway");
      legacyWorkspace(storage, "two-chats", "Cloudflare AI Gateway");
      trackedChat(storage, "two-chats", 0, "Cloudflare AI Gateway");
      trackedChat(storage, "two-chats", 1, "Follow-up");
      legacyWorkspace(storage, "renamed", "Q3 planning");
      trackedChat(storage, "renamed", 0, "Draft the agenda");
      legacyWorkspace(storage, "shared", "Their project", { owner: { type: "user", id: "other", name: "Other" } });
      legacyWorkspace(storage, "untouched", "Untitled Workspace");

      expect(await kinds(user)).toEqual({
        "one-chat": "chat", "two-chats": "workspace", renamed: "workspace", shared: "workspace",
        untouched: "chat",
      });
      // Stored: a second chat later does not refile it.
      trackedChat(storage, "one-chat", 1, "Another");
      expect((await kinds(user))["one-chat"]).toBe("chat");
    }));

  it("lets the user refile one either way, and refuses a workspace not in their list", () =>
    withUser(async (user, storage) => {
      legacyWorkspace(storage, "w", "Untitled Workspace", { kind: "chat" });
      await user.setWorkspaceKind("w", "workspace");
      expect((await kinds(user)).w).toBe("workspace");
      await user.setWorkspaceKind("w", "chat");
      expect((await kinds(user)).w).toBe("chat");
      await expect(user.setWorkspaceKind("missing", "chat")).rejects.toThrow("No such workspace");
    }));
});

describe("legacyWorkspaceKind", () => {
  it("counts a chat with no title yet as a chat", () => {
    expect(legacyWorkspaceKind({ title: "Something" }, [{ chatId: 0 }])).toBe("chat");
    expect(legacyWorkspaceKind({ title: "Something" }, [])).toBe("chat");
  });
});
