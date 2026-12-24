import type { DocumentBlock } from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import { editAgain, mergeBlocks, splitAgain } from "./document-merge.ts";

const text = (id: string, words: string): DocumentBlock => ({ id, type: "text", text: words });

describe("editAgain", () => {
  it("puts words typed on either side of the server's change in the server's words", () => {
    expect(editAgain("B", "BC", "BC more")).toBe("B more");
    expect(editAgain("B", "BC", "New BC")).toBe("New B");
    expect(editAgain("One big Two", "One Two", "One Two!")).toBe("One big Two!");
  });

  it("keeps mine whole where both changed the same words", () => {
    expect(editAgain("w901", "w901w902", " w2")).toBe(" w2");
  });
});

describe("mergeBlocks", () => {
  const base = [text("a", "One"), text("b", "Two")];

  it("keeps what each side added, changed and removed", () => {
    const server = [text("x", "Theirs"), text("a", "One"), text("b", "Two")];
    const mine = [text("a", "One!"), text("n", "Mine")];
    expect(mergeBlocks(server, base, mine)).toEqual([
      text("x", "Theirs"),
      text("a", "One!"),
      text("n", "Mine"),
    ]);
  });

  it("keeps the person's order, and a removed block they typed in since", () => {
    expect(mergeBlocks([text("a", "One")], base, [text("b", "Two!"), text("a", "One")])).toEqual([
      text("b", "Two!"),
      text("a", "One"),
    ]);
  });
});

describe("splitAgain", () => {
  const before = [text("a", "One"), text("b", "Two")];
  const removal = { before, after: [text("a", "OneTwo")] };
  const page = [text("a", "One"), text("n", "Two more")];

  it("finds the block that holds the words of the one a refusal puts back", () => {
    expect([...splitAgain(before, removal, page)]).toEqual([["n", text("b", "Two more")]]);
  });

  it("keeps the type picked for the new block since the split", () => {
    const heading: DocumentBlock = { id: "n", type: "heading", level: 1, text: "Two" };
    expect([...splitAgain(before, removal, [text("a", "One"), heading])]).toEqual([
      ["n", { ...heading, id: "b" }],
    ]);
  });

  it("leaves a new block alone when the words are not all there, or someone changed them", () => {
    const without = [text("a", "One"), text("n", "Other")];
    expect(splitAgain(before, removal, without).size).toBe(0);
    const changed = [text("a", "One"), text("b", "Two, by them")];
    expect(splitAgain(changed, removal, page).size).toBe(0);
  });

  it("leaves a new block alone while the words are still in the block they were joined to", () => {
    for (const words of ["New", "Two more"]) {
      const started = [text("a", "OneTwo"), text("n", words)];
      expect(splitAgain(before, removal, started).size).toBe(0);
    }
  });

  it("leaves a new block alone below one that was removed without a join", () => {
    const removed = { before, after: [text("a", "One")] };
    expect(splitAgain(before, removed, page).size).toBe(0);
  });
});
