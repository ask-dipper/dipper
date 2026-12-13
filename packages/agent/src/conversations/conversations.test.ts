// The conversation, its entry in Recent, and its usage mark change together.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, Harness, MemoryStorage } from "@earendil-works/pi-durable";
import { describe, expect, it, onTestFinished } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import {
  ConversationNotFound,
  createConversation,
  deleteConversation,
  knownIds,
  listConversations,
  markUnread,
  ownConversation,
  summaryWithRuns,
  touch,
  unrecordedConversations,
  type Store,
} from "./conversations.ts";
import { followedIn } from "../follow/follow.ts";
import { ClockDoc, FOLLOWED, FollowedDoc, InfoDoc } from "./docs.ts";
import { markUnrecorded, recordAndClear, unrecorded } from "./usage-marks.ts";

const context = BACKGROUND_CONTEXT;

async function testStore(): Promise<Store> {
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry: createRegistry() },
    context,
  );
  onTestFinished(async () => harness.close(context));
  return {
    harness,
    ids: new Map(),
    model: { provider: "faux", modelId: "faux-1" },
    thinking: "high",
    now: () => new Date("2026-11-18T14:00:00.000Z"),
  };
}

it("only a person's reply names the conversation, clears unread and resets quiet turns", async () => {
  const store = await testStore();
  const { harness } = store;
  const owner = "sam@acme.com";
  const { id } = await createConversation(store, owner);
  const conversation = await ownConversation(store, owner, id);
  const turn = { id: conversation.id, owner };
  await markUnread(store, conversation.id, true);
  await harness.commit(async (tx) => {
    const doc = await tx.doc(FollowedDoc, FOLLOWED, null);
    doc.conversations[id] = { owner, runs: [{ kind: "run", id: "run-1" }], quiet: 2 };
  }, context);

  async function checkActivity(
    at: string,
    { title, unread, quiet }: { title: string; unread: boolean; quiet: number },
  ): Promise<void> {
    const detail = await summaryWithRuns(store, conversation);
    if (detail === undefined) {
      throw new Error("Expected the conversation to exist.");
    }
    const { following, ...summary } = detail;
    expect(summary).toMatchObject({ id, title, unread, updatedAt: at, waiting: true });
    expect(following).toEqual([{ kind: "run", id: "run-1" }]);
    expect(await listConversations(store, owner)).toEqual([summary]);
    expect((await harness.snapshot(ClockDoc, conversation.id, context))?.at).toBe(at);
    const marks = await unrecordedConversations(store);
    expect(marks.map((mark) => [String(mark.conversation.id), mark.owner, mark.updatedAt])).toEqual(
      [[id, owner, at]],
    );
    expect((await followedIn(harness))[0]?.quiet).toBe(quiet);
  }

  const at = "2026-11-18T15:00:00.000Z";
  await harness.commit(async (tx) => touch(tx, { ...turn, scheduledAt: new Date(at) }), context);
  await checkActivity(at, { title: "", unread: true, quiet: 2 });

  const now = () => new Date("2026-11-18T16:00:00.000Z");
  await harness.commit(
    async (tx) => touch(tx, { ...turn, message: "First title\nMore", now }),
    context,
  );
  await checkActivity(now().toISOString(), { title: "First title", unread: false, quiet: 0 });
});

describe("a conversation's usage record", () => {
  it("keeps a newer message's mark when an earlier write finishes", async () => {
    const { harness } = await testStore();
    const first = { id: "1", owner: "sam@acme.com", at: "2026-11-18T14:00:00.000Z" };
    const next = { ...first, at: "2026-11-18T14:01:00.000Z" };
    await harness.commit(async (tx) => markUnrecorded(tx, first), context);
    await recordAndClear(harness, first.id, async () => {
      await harness.commit(async (tx) => markUnrecorded(tx, next), context);
    });
    expect(await unrecorded(harness)).toEqual([next]);
    await recordAndClear(harness, next.id, async () => Promise.resolve());
    expect(await unrecorded(harness)).toEqual([]);
  });

  it("writes even without a mark, and leaves a failed write for the next startup", async () => {
    const { harness } = await testStore();
    const mark = { id: "1", owner: "sam@acme.com", at: "2026-11-18T14:00:00.000Z" };
    await recordAndClear(harness, mark.id, async () => {
      await harness.commit(async (tx) => markUnrecorded(tx, mark), context);
    });
    expect(await unrecorded(harness)).toEqual([mark]);
    const failure = new Error("Ledger unavailable");
    expect(
      await rejectionOf(recordAndClear(harness, mark.id, async () => Promise.reject(failure))),
    ).toBe(failure);
    expect(await unrecorded(harness)).toEqual([mark]);
  });
});

describe("a deleted conversation", () => {
  it("refuses messages and scheduled turns found before the delete but committed after it", async () => {
    const store = await testStore();
    const { harness } = store;
    const { id } = await createConversation(store, "sam@acme.com");
    const found = await ownConversation(store, "sam@acme.com", id);
    await deleteConversation(store, "sam@acme.com", id);
    const owner = { id: found.id, owner: "sam@acme.com" };
    expect(
      await rejectionOf(
        harness.commit(
          async (tx) => touch(tx, { ...owner, message: "Hello", now: store.now }),
          context,
        ),
      ),
    ).toBeInstanceOf(ConversationNotFound);
    expect(
      await rejectionOf(
        harness.commit(async (tx) => touch(tx, { ...owner, scheduledAt: store.now() }), context),
      ),
    ).toBeInstanceOf(ConversationNotFound);
    expect(await harness.snapshot(InfoDoc, owner.id, context)).toBeUndefined();
    expect(await listConversations(store, "sam@acme.com")).toEqual([]);
  });

  it("isn't among the IDs the agent reads when it opens again", async () => {
    const store = await testStore();
    const { harness } = store;
    const kept = await createConversation(store, "sam@acme.com");
    const deleted = await createConversation(store, "sam@acme.com");
    await deleteConversation(store, "sam@acme.com", deleted.id);
    expect([...(await knownIds(harness)).keys()]).toEqual([kept.id]);
  });
});

describe("a conversation with a followed run", () => {
  it("is marked waiting until it is deleted, and then no longer followed", async () => {
    const store = await testStore();
    const { harness } = store;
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
    expect(await followedIn(harness)).toEqual([]);
  });
});
