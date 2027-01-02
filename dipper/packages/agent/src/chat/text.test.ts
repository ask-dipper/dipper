import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { createRegistry, Harness, MemoryStorage, watchEvents } from "@earendil-works/pi-durable";
import { expect, it } from "bun:test";
import { fromSnapshot } from "./text.ts";

type Said = ReturnType<typeof fauxAssistantMessage>;

/** What a client that got `sent`, then fell behind, is told once the transcript holds these. */
async function caughtUp(sent: string, said: readonly Said[], after: readonly string[]) {
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry: createRegistry() },
    BACKGROUND_CONTEXT,
  );
  try {
    const { id } = await harness.createConversation(
      { ownership: { kind: "ownerless" } },
      BACKGROUND_CONTEXT,
    );
    await harness.commit(async (tx) => {
      for (const message of said) {
        await tx.appendEntry(id, { kind: "pi.assistant", model: [message] });
      }
      for (const kind of after) {
        await tx.appendEntry(id, { kind, data: {} });
      }
    }, BACKGROUND_CONTEXT);
    const stream = await watchEvents(harness, id, BACKGROUND_CONTEXT);
    await stream.stop();
    return fromSnapshot(stream.snapshot, { blocks: [sent], sent }).map(({ type, ...rest }) =>
      "entryId" in rest ? { type } : { type, ...rest },
    );
  } finally {
    await harness.close(BACKGROUND_CONTEXT);
  }
}

const answer = fauxAssistantMessage([
  { type: "text", text: "Let me check the orders." },
  fauxToolCall("query_run", {}),
]);

it("finishes an answer that other entries followed while the client was behind", async () => {
  expect(await caughtUp("Let me", [answer], ["dipper.unasked", "dipper.routine.outcome"])).toEqual([
    { type: "text", delta: " check the orders." },
    { type: "text_saved" },
  ]);
});

it("withdraws a failed answer instead of repeating the one before it", async () => {
  const failed = fauxAssistantMessage("Six or", {
    stopReason: "error",
    errorMessage: "terminated",
  });
  expect(await caughtUp("Six or", [answer, failed], ["dipper.unasked"])).toEqual([
    { type: "text_replace", text: "" },
  ]);
});
