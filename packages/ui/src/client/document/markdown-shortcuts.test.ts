// Unit tests for Notion-style Markdown block and inline shortcut matching.
import { describe, expect, it } from "bun:test";
import { matchBlockShortcut, matchInlineShortcut } from "./markdown-shortcuts.ts";

describe("matchBlockShortcut", () => {
  it("matches #, ##, and ### heading prefixes including non-breaking spaces", () => {
    expect(matchBlockShortcut("# ")).toEqual({ type: "heading", level: 1, text: "" });
    expect(matchBlockShortcut("## Overview")).toEqual({
      type: "heading",
      level: 2,
      text: "Overview",
    });
    expect(matchBlockShortcut("###\u00a0Details")).toEqual({
      type: "heading",
      level: 3,
      text: "Details",
    });
    expect(matchBlockShortcut("#### Too deep")).toBeUndefined();
    expect(matchBlockShortcut("#hashtag")).toBeUndefined();
  });

  it("matches bullet and numbered list prefixes without false positives on numbers", () => {
    expect(matchBlockShortcut("- ")).toEqual({ type: "bullet", text: "" });
    expect(matchBlockShortcut("* Wholesale")).toEqual({ type: "bullet", text: "Wholesale" });
    expect(matchBlockShortcut("1. First step")).toEqual({
      type: "numbered",
      text: "First step",
    });
    expect(matchBlockShortcut("2) Second")).toEqual({ type: "numbered", text: "Second" });
    expect(matchBlockShortcut("2026 forecast")).toBeUndefined();
    expect(matchBlockShortcut("-dash")).toBeUndefined();
  });

  it("matches horizontal rule dashes", () => {
    expect(matchBlockShortcut("---")).toEqual({ type: "divider" });
    expect(matchBlockShortcut("----")).toEqual({ type: "divider" });
    expect(matchBlockShortcut("--")).toBeUndefined();
    expect(matchBlockShortcut("--- text")).toBeUndefined();
  });
});

describe("matchInlineShortcut", () => {
  it("matches **bold**, __bold__, *italic*, _italic_, and `code` at the caret", () => {
    expect(matchInlineShortcut("Hello **world**")).toEqual({
      start: 6,
      end: 15,
      tag: "strong",
      content: "world",
    });
    expect(matchInlineShortcut("__strong__")).toEqual({
      start: 0,
      end: 10,
      tag: "strong",
      content: "strong",
    });
    expect(matchInlineShortcut("Say *hi*")).toEqual({
      start: 4,
      end: 8,
      tag: "em",
      content: "hi",
    });
    expect(matchInlineShortcut("Say _hi_")).toEqual({
      start: 4,
      end: 8,
      tag: "em",
      content: "hi",
    });
    expect(matchInlineShortcut("Run `pnpm check`")).toEqual({
      start: 4,
      end: 16,
      tag: "code",
      content: "pnpm check",
    });
  });

  it("does not misfire mid-bold or on snake_case identifiers", () => {
    expect(matchInlineShortcut("**almost*")).toBeUndefined();
    expect(matchInlineShortcut("sales_net_revenue_")).toBeUndefined();
    expect(matchInlineShortcut("** **")).toBeUndefined();
    expect(matchInlineShortcut("``")).toBeUndefined();
  });
});
