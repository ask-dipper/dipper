import { describe, expect, it } from "bun:test";
import { CUT_AT, formatThread, warnings } from "./format.ts";
import type { Thread } from "./thread.ts";

const usage = { input: 1000, output: 50, cacheRead: 9000, cacheWrite: 0, cost: { total: 0.0125 } };

const thread: Thread = {
  id: "7",
  schema: 2,
  exists: true,
  removed: false,
  info: { owner: "sam@acme.com", title: "Net revenue", createdAt: "2026-01-01T00:00:00.000Z" },
  entries: [
    {
      id: 8,
      kind: "pi.user",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "What was net revenue?" },
            { type: "image", mimeType: "image/png" },
          ],
          timestamp: 0,
        },
      ],
    },
    {
      id: 9,
      kind: "pi.system",
      messages: [
        {
          role: "system",
          sections: { rules: "Be plain.", now: "It is noon." },
          timestamp: 1000,
          toolsAdded: [{ name: "query_run" }],
        },
      ],
    },
    {
      id: 10,
      kind: "pi.assistant",
      messages: [
        {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "Use the metric." },
            { type: "text", text: "Let me check." },
            { type: "toolCall", id: "call_1", name: "query_run", arguments: { measures: ["a"] } },
          ],
          timestamp: 2000,
          provider: "openai",
          model: "gpt",
          usage,
          stopReason: "toolUse",
          durationMs: 1500,
        },
      ],
    },
    {
      id: 11,
      kind: "pi.tool-result",
      messages: [
        {
          role: "toolResult",
          toolCallId: "call_1",
          toolName: "query_run",
          content: [{ type: "text", text: "x".repeat(CUT_AT + 10) }],
          isError: true,
          timestamp: 3000,
        },
      ],
    },
    {
      id: 12,
      kind: "pi.assistant",
      messages: [
        {
          role: "assistant",
          content: [],
          timestamp: 4000,
          stopReason: "error",
          errorMessage: "Provider is not configured",
        },
      ],
    },
    { id: 13, raw: '{"kind":"pi.future"}' },
  ],
};

describe("formatting a thread", () => {
  it("prints who and what, then every entry with its number, tool calls, results, and errors", () => {
    const text = formatThread(thread, { full: false, source: "acme" });

    expect(text).toBe(
      [
        "Thread 7 in acme",
        "Title: Net revenue",
        "Owner: sam@acme.com",
        "Started: 2026-01-01T00:00:00.000Z · last message: (unknown)",
        "AI model use: 1 call, 10,050 tokens, $0.0125",
        "",
        "#8 1970-01-01T00:00:00.000Z person",
        "  What was net revenue?",
        "  [image image/png]",
        "",
        "#9 1970-01-01T00:00:01.000Z system: rules (9 characters), now (11 characters)",
        "  tools: +query_run",
        "",
        "#10 1970-01-01T00:00:02.000Z agent · openai/gpt · 10,000 in (9,000 cached) / 50 out · $0.0125 · 1.5s · toolUse",
        "  [thinking] Use the metric.",
        "  Let me check.",
        "  → query_run (call_1)",
        '    {"measures":["a"]}',
        "",
        `#11 1970-01-01T00:00:03.000Z ← query_run failed (call_1)\n  ${"x".repeat(CUT_AT)}… (10 more characters; --full shows them)`,
        "",
        "#12 1970-01-01T00:00:04.000Z agent · error",
        "  ! Provider is not configured",
        "",
        "#13 unrecognised entry",
        '  {"kind":"pi.future"}',
      ].join("\n"),
    );
  });

  it("shows long tool text and the system prompt in full when asked", () => {
    const text = formatThread(thread, { full: true, source: "acme" });

    expect(text).toContain("x".repeat(CUT_AT + 10));
    expect(text).toContain("  tools: +query_run\n  Be plain.\n  It is noon.");
  });

  it("says when the owner removed the thread", () => {
    const text = formatThread({ ...thread, removed: true }, { full: false, source: "acme" });

    expect(text).toContain("Removed from history by its owner.");
  });

  it("warns when the store's schema is one this reader doesn't know", () => {
    expect(warnings(thread)).toEqual([]);
    expect(warnings({ ...thread, schema: 3 })).toEqual([
      "The chat store has schema 3; this reader knows 2. Entries it can't read print raw.",
    ]);
  });
});
