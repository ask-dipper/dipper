// A message on its way when its conversation is deleted is refused, and recreates nothing.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, Harness, MemoryStorage } from "@earendil-works/pi-durable";
import { describe, expect, it } from "vitest";
import {
  ConversationNotFound,
  createConversation,
  deleteConversation,
  findConversation,
  knownIds,
  listConversations,
  touch,
  type Store,
} from "./conversations.ts";
import { followedIn } from "../follow/follow.ts";
import { FOLLOWED, FollowedDoc, InfoDoc } from "./docs.ts";

const context = BACKGROUND_CONTEXT;

describe("a deleted conversation", () => {
  it("refuses a message found before the delete but committed after it", async () => {
    const registry = createRegistry();
    const harness = await Harness.open(
      new MemoryStorage(),
      { models: createModels(), registry },
      context,
    );
    const store: Store = {
      harness,
      ids: new Map(),
      model: { provider: "faux", modelId: "faux-1" },
      thinking: "high",
      now: () => new Date("2026-11-18T14:00:00.000Z"),
    };
    const { id } = await createConversation(store, "sam@acme.com");
    const found = await findConversation(store, "sam@acme.com", id);
    expect(found).toBeDefined();
    await deleteConversation(store, "sam@acme.com", id);
    const owner = { id: found?.id ?? harnessIdMissing(), owner: "sam@acme.com" };
    await expect(
      harness.commit(async (tx) => touch(tx, store, owner, "Hello"), context),
    ).rejects.toThrow(ConversationNotFound);
    await expect(harness.snapshot(InfoDoc, owner.id, context)).resolves.toBeUndefined();
    await expect(listConversations(store, "sam@acme.com")).resolves.toEqual([]);
    await harness.close(context);
  });

  it("isn't among the IDs the agent reads when it opens again", async () => {
    const harness = await Harness.open(
      new MemoryStorage(),
      { models: createModels(), registry: createRegistry() },
      context,
    );
    const store: Store = {
      harness,
      ids: new Map(),
      model: { provider: "faux", modelId: "faux-1" },
      thinking: "high",
      now: () => new Date("2026-11-18T14:00:00.000Z"),
    };
    const kept = await createConversation(store, "sam@acme.com");
    const deleted = await createConversation(store, "sam@acme.com");
    await deleteConversation(store, "sam@acme.com", deleted.id);
    expect([...(await knownIds(harness)).keys()]).toEqual([kept.id]);
    await harness.close(context);
  });
});

describe("a conversation with a followed run", () => {
  it("is marked waiting until it is deleted, and then no longer followed", async () => {
    const harness = await Harness.open(
      new MemoryStorage(),
      { models: createModels(), registry: createRegistry() },
      context,
    );
    const store: Store = {
      harness,
      ids: new Map(),
      model: { provider: "faux", modelId: "faux-1" },
      thinking: "high",
      now: () => new Date("2026-11-18T14:00:00.000Z"),
    };
    const { id } = await createConversation(store, "sam@acme.com");
    const other = await createConversation(store, "sam@acme.com");
    await harness.commit(async (tx) => {
      const doc = await tx.doc(FollowedDoc, FOLLOWED, null);
      doc.conversations[id] = {
        owner: "sam@acme.com",
        runs: [{ kind: "run", id: "run-1" }],
        quiet: 0,
      };
    }, context);
    const listed = await listConversations(store, "sam@acme.com");
    expect(listed.find((talk) => talk.id === id)?.waiting).toBe(true);
    expect(listed.find((talk) => talk.id === other.id)?.waiting).toBeUndefined();
    await deleteConversation(store, "sam@acme.com", id);
    await expect(followedIn(harness)).resolves.toEqual([]);
    await harness.close(context);
  });
});

function harnessIdMissing(): never {
  throw new Error("The conversation wasn't found before the delete.");
}
