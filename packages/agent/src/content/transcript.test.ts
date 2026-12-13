import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId, EntryId, EntryRecord } from "@earendil-works/pi-durable";
import { expect, it, vi } from "bun:test";
import { newestFirst, readTranscript, type Transcript } from "./transcript.ts";

const isEntryId = (value: number): value is EntryId => Number.isSafeInteger(value) && value > 0;
const isConversationId = (value: number): value is ConversationId =>
  Number.isSafeInteger(value) && value > 0;

function entry(id: number): EntryRecord {
  const conversationId = 1;
  if (!isEntryId(id) || !isConversationId(conversationId)) {
    throw new Error("Expected positive entry and conversation IDs.");
  }
  return { id, conversationId, kind: "test" };
}

it("reads every page in order, including past an empty page with a cursor", async () => {
  const entries = vi
    .fn<Transcript["entries"]>()
    .mockResolvedValueOnce({ items: [entry(1), entry(2)], next: { page: 2 } })
    .mockResolvedValueOnce({ items: [], next: { page: 3 } })
    .mockResolvedValueOnce({ items: [entry(3)] });
  const seen: number[] = [];
  await readTranscript({ entries }, ({ id }) => {
    seen.push(id);
  });
  expect(seen).toEqual([1, 2, 3]);
  expect(entries.mock.calls.map(([query, , cursor]) => [query.order, cursor])).toEqual([
    ["ascending", undefined],
    ["ascending", { page: 2 }],
    ["ascending", { page: 3 }],
  ]);
});

it("keeps the upper bound when reading back and stops as soon as the caller is done", async () => {
  const entries = vi
    .fn<Transcript["entries"]>()
    .mockResolvedValueOnce({ items: [entry(3)], next: { page: 2 } })
    .mockResolvedValueOnce({ items: [entry(2)], next: { page: 3 } });
  const newest = entry(3).id;
  const seen: number[] = [];
  for await (const { id } of newestFirst({ entries }, newest)) {
    seen.push(id);
    if (id === 2) {
      break;
    }
  }
  expect(seen).toEqual([3, 2]);
  const query = { order: "descending", maxEntryId: newest } as const;
  expect(entries.mock.calls).toEqual([
    [query, 100, undefined, BACKGROUND_CONTEXT],
    [query, 100, { page: 2 }, BACKGROUND_CONTEXT],
  ]);
});
