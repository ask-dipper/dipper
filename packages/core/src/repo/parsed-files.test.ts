import { expect, it, vi } from "bun:test";
import { latestParsed, parsedFiles } from "./parsed-files.ts";

it("keeps only the last pair of settings, dropping it even when a replacement fails", () => {
  const parse = vi.fn((text: string, other?: string) => {
    if (text === "broken") {
      throw new Error("broken settings");
    }
    return { text, other };
  });
  const read = latestParsed(parse);
  const first = read("a", "b");
  expect(read("a", "b")).toBe(first);
  expect(() => read("broken", "b")).toThrow("broken settings");
  expect(() => read("broken", "b")).toThrow("broken settings");
  expect(read("a", "b")).not.toBe(first);
  expect(read("a")).toEqual({ text: "a", other: undefined });
  expect(parse).toHaveBeenCalledTimes(5);
});

it("counts both files toward the settings limit and bypasses large inputs", () => {
  const read = latestParsed((text, other) => ({ text, other }));
  const half = "a".repeat(32_768);
  expect(read(half, half)).toBe(read(half, half));
  const more = `${half}b`;
  expect(read(half, more)).not.toBe(read(half, more));
});

it("keeps a catalog of small files within the same text budget", () => {
  const read = parsedFiles<boolean>();
  const parse = vi.fn(() => true);
  const text = "a".repeat(3000);
  for (let scan = 0; scan < 2; scan += 1) {
    for (let i = 0; i < 160; i += 1) {
      read([String(i)], text, parse);
    }
  }
  expect(parse).toHaveBeenCalledTimes(160);
});

it("keeps frequently read entries through a scan larger than its budget", () => {
  const read = parsedFiles<boolean>();
  const parse = vi.fn(() => true);
  const text = "a".repeat(16_384);
  const open = vi.fn(() => true);
  read(["pinned"], text, open);
  read(["pinned"], text, open);
  for (let scan = 0; scan < 2; scan += 1) {
    for (let i = 0; i < 48; i += 1) {
      read([String(i)], text, parse);
    }
  }
  read(["pinned"], text, open);
  expect(open).toHaveBeenCalledOnce();
  // Up to 32 full-sized files including the pinned one. At least half survive a scan.
  expect(parse.mock.calls.length).toBeGreaterThanOrEqual(48 + 17);
  expect(parse.mock.calls.length).toBeLessThanOrEqual(48 + 32);
});

it("never keeps oversized or invalid values, including replacements", () => {
  const read = parsedFiles<boolean>((valid) => valid);
  const parse = vi.fn(() => true);
  read(["0"], "small", parse);
  const large = "a".repeat(16_385);
  read(["0"], large, parse);
  read(["0"], large, parse);
  read(["0"], "small", parse);
  expect(parse).toHaveBeenCalledTimes(4);
  const invalid = vi.fn(() => false);
  read(["0"], "broken", invalid);
  read(["0"], "broken", invalid);
  expect(invalid).toHaveBeenCalledTimes(2);
});
