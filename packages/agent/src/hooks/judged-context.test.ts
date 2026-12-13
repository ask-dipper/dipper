// What the decision model reads of a conversation (concept/commands.md): the person's own
// instruction for the newest turn, which in a turn Dipper started is never an older message.
import type { Message } from "@earendil-works/pi-ai";
import type {
  Conversation,
  ConversationId,
  EntryId,
  EntryRecord,
  JsonObject,
} from "@earendil-works/pi-durable";
import { describe, expect, it } from "bun:test";
import { instructionIn } from "../conversations/turn-instruction.ts";
import { saidIn } from "./judged-context.ts";

const isEntryId = (value: number): value is EntryId => Number.isSafeInteger(value) && value > 0;
const isConversationId = (value: number): value is ConversationId =>
  Number.isSafeInteger(value) && value > 0;

type Draft = Pick<EntryRecord, "kind"> & {
  readonly data?: JsonObject;
  readonly model?: readonly Message[];
};

const typed = (text: string): Draft => ({ kind: "dipper.message", data: { text } });
const answer: Draft = { kind: "dipper.message", data: { answered: 0 } };
const agent = (text: string): Draft => ({
  kind: "assistant",
  model: [
    {
      role: "assistant",
      content: [{ type: "text", text }],
      api: "faux",
      provider: "faux",
      model: "faux-1",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "stop",
      timestamp: 0,
    },
  ],
});
const routine = (fields: JsonObject): Draft => ({
  kind: "dipper.routine",
  data: { routineId: "r1", routineName: "Follow-up", at: "", line: "", ran: true, ...fields },
});
const followed = (fields: JsonObject): Draft => ({
  kind: "dipper.followed",
  data: { line: "Run of shop orders succeeded.", carried: true, ...fields },
});

/** A conversation of these entries, oldest first, numbered from 1. */
function conversationOf(drafts: readonly Draft[]): Pick<Conversation, "entries"> {
  const conversationId = 1;
  const entries = drafts.flatMap((draft, at): EntryRecord[] => {
    const id = at + 1;
    return isEntryId(id) && isConversationId(conversationId)
      ? [{ ...draft, id, conversationId }]
      : [];
  });
  return {
    entries: async ({ minEntryId = 0, maxEntryId = Infinity }) =>
      Promise.resolve({
        items: entries.filter(({ id }) => id >= minEntryId && id <= maxEntryId).toReversed(),
      }),
  };
}

const said = async (drafts: readonly Draft[]) => saidIn(conversationOf(drafts));

describe("what the judge reads", () => {
  it("reads the person's last typed message and the agent's words before it", async () => {
    expect(await said([agent("Rename it?"), typed("Yes."), agent("On it.")])).toEqual({
      person: "Yes.",
      agentBefore: "Rename it?",
    });
  });

  it("reads a one-off routine's prompt, never an older message", async () => {
    const run = routine({ kind: "one_off", prompt: "Check conversion." });
    expect(await said([typed("Discard the draft."), agent("Done."), run])).toEqual({
      person: "Check conversion.",
      agentBefore: "",
    });
  });

  it("reads nothing in a recurring routine's run, or a one-off's with no prompt", async () => {
    expect(await said([typed("Discard it."), routine({ kind: "recurring" })])).toBe(undefined);
    expect(await said([typed("Discard it."), routine({ kind: "one_off" })])).toBe(undefined);
  });

  it("reads the instruction a followed run's note names, not a later message", async () => {
    const drafts = [agent("Hi."), typed("Load, then publish."), typed("Unrelated."), agent("Ok.")];
    expect(await said([...drafts, followed({ said: 2 })])).toEqual({
      person: "Load, then publish.",
      agentBefore: "Hi.",
    });
    const run = routine({ kind: "one_off", prompt: "Load, then publish." });
    expect(await said([run, typed("Unrelated."), followed({ said: 1 })])).toEqual({
      person: "Load, then publish.",
      agentBefore: "",
    });
  });

  it("carries the original instruction ID into the next run even across a later reply", async () => {
    const entries = [
      agent("Should I refresh it?"),
      typed("  Load it.  "),
      typed("A later request."),
      followed({ said: 2 }),
    ];
    const original: number | undefined = (await instructionIn(conversationOf(entries)))?.id;
    expect(original).toBe(2);
    expect(await said([...entries, followed({ said: original ?? 0 })])).toEqual({
      person: "Load it.",
      agentBefore: "Should I refresh it?",
    });
  });

  it("reads nothing when a followed run's note names no typed instruction", async () => {
    expect(await said([typed("Load it."), followed({})])).toBe(undefined);
    expect(await said([typed("Load it."), answer, followed({ said: 2 })])).toBe(undefined);
    expect(await said([typed("Load it."), followed({ said: 9 })])).toBe(undefined);
  });

  it("never substitutes another entry for the exact instruction a followed run names", async () => {
    const latest = conversationOf([typed("An unrelated request."), followed({ said: 9 })]);
    const unrelated = conversationOf([typed("An unrelated request.")]);
    const actual = await saidIn({
      entries: async (query, ...rest) =>
        query.minEntryId === undefined
          ? latest.entries(query, ...rest)
          : unrelated.entries({}, ...rest),
    });
    expect(actual).toBeUndefined();
  });

  it("passes over notes that started no turn", async () => {
    const quiet = followed({ carried: false, said: 1 });
    const unrun = routine({ kind: "one_off", prompt: "Publish it.", ran: false });
    const run = routine({ kind: "one_off", prompt: "Check conversion." });
    expect(await said([run, quiet, unrun])).toEqual({
      person: "Check conversion.",
      agentBefore: "",
    });
  });

  it("reads nothing after an answer on a card", async () => {
    expect(await said([typed("Rename it."), answer])).toBe(undefined);
  });
});
