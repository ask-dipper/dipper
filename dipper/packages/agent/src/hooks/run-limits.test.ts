// The runaway guard counts a run's turns through a compaction (concept/models-and-usage.md#caps).
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import {
  createRegistry,
  Harness,
  MemoryStorage,
  type EntryRecord,
} from "@earendil-works/pi-durable";
import { expect, it, onTestFinished } from "bun:test";
import { createConversation, ownConversation, type Store } from "../conversations/conversations.ts";
import { carriesOn } from "../conversations/followed-runs.ts";
import { openWorkspace } from "../test/fixtures.ts";
import { stoppedAtLimit } from "./run-limits.ts";

const context = BACKGROUND_CONTEXT;
type Entry = Pick<EntryRecord, "kind" | "model">;

const user = (kind = "pi.user"): Entry => ({
  kind,
  model: [{ role: "user", content: "Go on", timestamp: 0 }],
});
const turn = (stopReason: "toolUse" | "error" = "toolUse"): Entry => ({
  kind: "pi.assistant",
  model: [fauxAssistantMessage("Working.", { stopReason })],
});
const result: Entry = {
  kind: "pi.tool_result",
  model: [
    {
      role: "toolResult",
      toolCallId: "call",
      toolName: "run_command",
      content: [],
      isError: false,
      timestamp: 0,
    },
  ],
};

/** Whether a run of these entries, oldest first, stopped at the limit. */
async function stopped(entries: readonly Entry[]): Promise<boolean> {
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry: createRegistry() },
    context,
  );
  onTestFinished(async () => harness.close(context));
  const store: Store = {
    harness,
    ids: new Map(),
    model: { provider: "faux", modelId: "faux-1" },
    thinking: "high",
    now: () => new Date("2026-11-18T14:00:00.000Z"),
    workspace: openWorkspace,
  };
  const { id } = await createConversation(store, "maya@acme.com", {});
  const conversation = await ownConversation(store, "maya@acme.com", id);
  await conversation.commit(async (tx) => {
    for (const entry of entries) {
      await tx.appendEntry(conversation.id, entry);
    }
  }, context);
  return stoppedAtLimit(conversation);
}
const turns = (count: number) => Array.from({ length: count }, () => [turn(), result]).flat();

it("stops a run after 100 turns, and not before", async () => {
  expect(await stopped([user(), ...turns(99)])).toBe(false);
  expect(await stopped([user(), ...turns(100)])).toBe(true);
  expect(await stopped([user(), ...turns(99), turn()])).toBe(false);
});

it("counts on through a compaction, and starts again at the person's message", async () => {
  const compacted = [...turns(60), user("pi.compaction"), ...turns(40)];
  expect(await stopped([user(), ...compacted])).toBe(true);
  expect(await stopped([user(), ...turns(60), user(), ...turns(40)])).toBe(false);
});

it("leaves out a reply that failed", async () => {
  expect(await stopped([user(), ...turns(99), turn("error"), result])).toBe(false);
});

it("carries on after 20 runs in a row, then waits for the person", () => {
  expect(carriesOn(19, false)).toBe(true);
  expect(carriesOn(20, false)).toBe(false);
  expect(carriesOn(0, true)).toBe(false);
});
