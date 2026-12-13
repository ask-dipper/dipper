import { expect, it } from "bun:test";
import type { Message } from "@earendil-works/pi-ai";
import { messageText, resultIn, textBlocks } from "./blocks.ts";
import { dipperNote, withoutNotes } from "./notes.ts";

it("keeps text blocks separate for tools and joins them in a message", () => {
  const content: Extract<Message, { role: "toolResult" }>["content"] = [
    { type: "text", text: "first" },
    { type: "image", data: "AA==", mimeType: "image/png" },
    { type: "text", text: "second" },
  ];
  expect(textBlocks(content)).toEqual(["first", "second"]);
  expect(messageText(content)).toBe("firstsecond");
  expect(messageText("plain text")).toBe("plain text");
});

it("reads the first valid result and its date past labels, malformed JSON and other results", () => {
  const blocks = [
    '<tool-result source="example">',
    "{",
    '{"result": false}',
    '{"result": 1, "asOf": 2}',
    '  {"result": 3, "asOf": "2026-01-01"}',
    '{"result": 4}',
    "</tool-result>",
  ];
  const isNumber = (value: unknown): value is number => typeof value === "number";
  expect(resultIn(blocks, isNumber)).toEqual({ result: 3, asOf: "2026-01-01" });
  expect(resultIn(blocks.slice(5), isNumber)).toEqual({ result: 4, asOf: null });
  expect(resultIn(blocks.slice(0, 4), isNumber)).toBeUndefined();
});

it("removes every Dipper note while preserving the person's words", () => {
  const text = "Compare this\nwith last week.";
  expect(withoutNotes(text + dipperNote("a\nb") + dipperNote("c"))).toBe(text);
});
