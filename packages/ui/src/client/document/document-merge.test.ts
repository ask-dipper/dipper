import type { DocumentBlock } from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import { editAgain, mergeBlocks } from "./document-merge.ts";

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
