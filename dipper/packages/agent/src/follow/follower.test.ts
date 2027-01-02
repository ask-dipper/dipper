// What a process that stopped partway through telling a chat leaves for the next one to finish.
import { createModels } from "@earendil-works/pi-ai/models";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createRegistry, Harness, MemoryStorage } from "@earendil-works/pi-durable";
import { memoryJobs, contextFor, fixtureRepo } from "@dipper/core";
import { afterEach, beforeEach, expect, it, jest } from "bun:test";
import { createConversation, ownConversation } from "../conversations/conversations.ts";
import { FOLLOWED, FollowedDoc } from "../conversations/docs.ts";
import { followedFor } from "../conversations/followed-runs.ts";
import { readTranscript } from "../content/transcript.ts";
import { startFollowing } from "./follower.ts";

const MAYA = "maya@acme.com";

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

it("goes by the note already sent when its person has reached a limit since", async () => {
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry: createRegistry() },
    BACKGROUND_CONTEXT,
  );
  const store = {
    harness,
    ids: new Map(),
    model: { provider: "faux", modelId: "faux-1" },
    thinking: "off",
    now: () => new Date("2026-11-18T14:00:00.000Z"),
  } as const;
  const { id } = await createConversation(store, MAYA);
  const conversation = await ownConversation(store, MAYA, id);
  // The last process sent the note as a turn, and stopped before it forgot the run.
  const run = { kind: "run", id: "r_0190a1b2c3d47e8f9a0b1c2d3e4f5a6b" } as const;
  await conversation.submit(
    { type: "input", content: "It ended.", requestId: `followed:${run.kind}:${run.id}` },
    BACKGROUND_CONTEXT,
  );
  await harness.commit(async (tx) => {
    const doc = await tx.doc(FollowedDoc, FOLLOWED, null);
    doc.conversations[id] = { owner: MAYA, runs: [run], quiet: 0 };
  }, BACKGROUND_CONTEXT);

  const repoDir = await fixtureRepo();
  const cube = { apiUrl: "http://127.0.0.1:1", secret: "test" };
  const told = Promise.withResolvers<boolean>();
  const stop = startFollowing({
    store,
    contextOf: async (email) => ({
      ...(await contextFor({ repoDir, cube }, email, { name: "chat" })),
      work: memoryJobs(),
    }),
    capped: async () => Promise.resolve(true),
    canAnswer: async () => Promise.resolve(true),
    beforeRun: async () => Promise.resolve(),
    afterRun: async (_owner, _id, carries) => {
      told.resolve(carries);
      return Promise.resolve();
    },
    onError: told.reject,
  });
  try {
    jest.advanceTimersByTime(15_000);
    expect(await told.promise).toBe(true);
    expect(await followedFor(harness, id)).toEqual([]);
    const kinds: string[] = [];
    await readTranscript(conversation, ({ kind }) => kinds.push(kind));
    expect(kinds).not.toContain("dipper.followed");
  } finally {
    stop();
    await harness.close(BACKGROUND_CONTEXT);
  }
});
