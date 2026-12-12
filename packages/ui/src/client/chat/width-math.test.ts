// The chat panel's width as numbers (concept/chat.md): what a drag or a stored value may come to.
import { describe, expect, it } from "bun:test";
import { clampWidth, docks, maxWidth, parseWidth, START_WIDTH } from "./width-math.ts";

describe("clampWidth", () => {
  it("keeps a width between 320 and 720 pixels in a wide window", () => {
    expect(clampWidth(100, 1600)).toBe(320);
    expect(clampWidth(500, 1600)).toBe(500);
    expect(clampWidth(900, 1600)).toBe(720);
  });

  it("rounds to a whole pixel", () => {
    expect(clampWidth(412.6, 1600)).toBe(413);
  });

  it("never takes more than 60% of a small window", () => {
    expect(clampWidth(700, 1000)).toBe(600);
    expect(clampWidth(500, 1000)).toBe(500);
  });

  it("stays at 320 in a window too narrow for 60% to reach it", () => {
    expect(clampWidth(500, 400)).toBe(320);
  });
});

describe("maxWidth", () => {
  it("never says under 320, even in a tiny window", () => {
    expect(maxWidth(400)).toBe(320);
  });
});

describe("parseWidth", () => {
  it("reads a width between 320 and 720", () => {
    expect(parseWidth(320)).toBe(320);
    expect(parseWidth(560)).toBe(560);
    expect(parseWidth(720)).toBe(720);
  });

  it.each([
    ["not a number", Number.NaN],
    ["too narrow", 319],
    ["too wide", 721],
    ["nothing stored", null],
    ["an object", { width: 500 }],
  ])("falls back to the starting width for %s", (_name, value) => {
    expect(parseWidth(value)).toBe(START_WIDTH);
  });
});

describe("docks", () => {
  it("is true where the page keeps 320 pixels beside the narrowest panel", () => {
    expect(docks(640)).toBe(true);
    expect(docks(1280)).toBe(true);
  });

  it("is false in a narrower window, where the chat is a full page", () => {
    expect(docks(639)).toBe(false);
    expect(docks(390)).toBe(false);
  });
});
