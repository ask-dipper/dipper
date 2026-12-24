import { expect, it } from "bun:test";
import { newerThan } from "./releases.ts";

const release = (version: string) => ({ version, breaking: false, notes: "- No upgrade step." });
const [first, second, third] = [release("0.9.0"), release("0.10.0"), release("1.0.0")];
const changelog = { releases: [first, second, third], unreleased: "- Next." };

it("compares the pinned version with the changelog's", () => {
  expect(newerThan("nightly", changelog)).toEqual({
    pinned: "nightly",
    latest: "1.0.0",
    newer: [],
    unreleased: "- Next.",
  });
  expect(newerThan("1.0.0", changelog)).toEqual({ pinned: "1.0.0", latest: "1.0.0", newer: [] });
  expect(newerThan("0.9.0", changelog)).toEqual({
    pinned: "0.9.0",
    latest: "1.0.0",
    newer: [second, third],
  });
  expect(newerThan("0.8.0", changelog)).toBeUndefined();
});
