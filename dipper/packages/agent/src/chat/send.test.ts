import type { AttachedFiles } from "@dipper/core";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { expect, it, vi } from "bun:test";
import { MAYA, open } from "../test/conversation.ts";

const text = "region,total\nEast,2\n";
const message = {
  text: "What is the total?",
  requestId: "one",
  files: [{ name: "totals.csv", base64: Buffer.from(text).toString("base64") }],
};

async function chat() {
  const keep = vi.fn<AttachedFiles["keep"]>(async () => Promise.resolve("file-id"));
  const attachedFiles = { keep, read: async () => Promise.resolve(undefined) };
  const { agent } = await open({
    ports: { attachedFiles },
    responses: [fauxAssistantMessage("Two."), fauxAssistantMessage("Two.")],
  });
  return { agent, keep };
}

it("keeps one copy of an attachment when a send overlaps a retry or is retried later", async () => {
  const { agent, keep } = await chat();
  const { id } = await agent.create(MAYA);
  const send = async () => agent.send(MAYA, id, message);
  await Promise.all([send(), send()]);
  await agent.idle(MAYA, id);
  await send();
  expect(keep.mock.calls).toEqual([[{ person: MAYA, conversation: id, name: "totals.csv", text }]]);
});

it("lets the same request through after a failed send and in a different conversation", async () => {
  const { agent, keep } = await chat();
  const reason = new Error("No space");
  keep.mockRejectedValueOnce(reason);
  const first = await agent.create(MAYA);
  const second = await agent.create(MAYA);
  const attempt = async () => agent.send(MAYA, first.id, message);
  const results = await Promise.allSettled([attempt(), attempt()]);
  expect(results).toEqual([
    { status: "rejected", reason },
    { status: "rejected", reason },
  ]);
  await Promise.all([first, second].map(async ({ id }) => agent.send(MAYA, id, message)));
  await Promise.all([first, second].map(async ({ id }) => agent.idle(MAYA, id)));
  expect(keep.mock.calls.map(([file]) => file.conversation).sort()).toEqual(
    [first.id, first.id, second.id].sort(),
  );
});
