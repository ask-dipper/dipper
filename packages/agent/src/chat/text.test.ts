// How an answer's text reaches the chat when Pi Durable commits it in pieces: as deltas, as whole
// blocks, or as the whole message.
import { describe, expect, it } from "bun:test";
import { fromSnapshot, textEvents, type Streamed } from "./text.ts";

const usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

describe("textEvents", () => {
  it("sends each new piece of text once, however it was committed", () => {
    const streamed: Streamed = { blocks: [], sent: "" };
    const text = (value: string) => ({ type: "text" as const, text: value });
    expect(
      textEvents(
        { type: "message_start", message: { role: "user", content: "", timestamp: 0 } },
        streamed,
      ),
    ).toEqual([]);
    const start = { type: "text_start" as const, contentIndex: 0, block: text("Net revenue ") };
    const delta = { type: "text_delta" as const, contentIndex: 0, delta: "last week" };
    expect(
      textEvents({ type: "message_update", usage, changes: [start, delta] }, streamed),
    ).toEqual([{ type: "text", delta: "Net revenue last week" }]);
    const block = {
      type: "block" as const,
      contentIndex: 0,
      block: text("Net revenue last week was $18,314."),
    };
    expect(textEvents({ type: "message_update", usage, changes: [block] }, streamed)).toEqual([
      { type: "text", delta: " was $18,314." },
    ]);
    const message = {
      role: "assistant" as const,
      content: [text("Net revenue last week was $18,314.40.")],
      api: "faux",
      provider: "faux",
      model: "faux-1",
      usage,
      stopReason: "stop" as const,
      timestamp: 0,
    };
    expect(
      textEvents(
        { type: "message_update", usage, changes: [{ type: "message", message }] },
        streamed,
      ),
    ).toEqual([{ type: "text", delta: "40." }]);
  });

  it("sends the text a partial answer already holds when it starts", () => {
    const streamed: Streamed = { blocks: ["old"], sent: "old" };
    const message = {
      role: "assistant" as const,
      content: [{ type: "text" as const, text: "Last week (" }],
      api: "faux",
      provider: "faux",
      model: "faux-1",
      usage,
      stopReason: "stop" as const,
      timestamp: 0,
    };
    expect(textEvents({ type: "message_start", message }, streamed)).toEqual([
      { type: "text", delta: "Last week (" },
    ]);
    const delta = { type: "text_delta" as const, contentIndex: 0, delta: "Nov 2–8)" };
    expect(textEvents({ type: "message_update", usage, changes: [delta] }, streamed)).toEqual([
      { type: "text", delta: "Nov 2–8)" },
    ]);
  });
});

/** An answer in flight, as a snapshot holds it. */
const partial = (value: string) => ({
  role: "assistant" as const,
  content: [{ type: "text" as const, text: value }],
  api: "faux",
  provider: "faux",
  model: "faux-1",
  usage,
  stopReason: "stop" as const,
  timestamp: 0,
});

const snapshot = (value: string | undefined) => ({
  type: "snapshot" as const,
  entries: [],
  ...(value === undefined ? {} : { generation: { attempt: 1, message: partial(value) } }),
  tools: [],
  nestedTools: [],
  compactions: [],
  inbox: [],
  agent: {},
  usage: { models: {}, tools: {} },
});

describe("a watch that begins mid-answer or falls behind", () => {
  it("starts from the whole text so far", () => {
    const streamed: Streamed = { blocks: [], sent: "" };
    expect(fromSnapshot(snapshot("Net revenue last"), streamed)).toEqual([
      { type: "text", delta: "Net revenue last" },
    ]);
    const delta = { type: "text_delta" as const, contentIndex: 0, delta: " week" };
    expect(textEvents({ type: "message_update", usage, changes: [delta] }, streamed)).toEqual([
      { type: "text", delta: " week" },
    ]);
  });

  it("appends what a fresh snapshot adds, and replaces the text when it no longer matches", () => {
    const streamed: Streamed = { blocks: ["Net rev"], sent: "Net rev" };
    expect(textEvents(snapshot("Net revenue was"), streamed)).toEqual([
      { type: "text", delta: "enue was" },
    ]);
    expect(textEvents(snapshot("Gross sales were"), streamed)).toEqual([
      { type: "text_replace", text: "Gross sales were" },
    ]);
    expect(textEvents(snapshot(undefined), streamed)).toEqual([]);
  });

  it("starts fresh when the snapshot contains a new answer after a saved one", () => {
    const streamed: Streamed = { blocks: ["Checking"], sent: "Checking", saved: "entry-1" };
    expect(fromSnapshot(snapshot("Checking another table"), streamed)).toEqual([
      { type: "text", delta: "Checking another table" },
    ]);
  });
});
