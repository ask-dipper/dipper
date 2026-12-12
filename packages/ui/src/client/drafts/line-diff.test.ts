import { expect, test } from "bun:test";
import { lineDiff } from "./line-diff.ts";

test("marks each line kept, removed, or added, in order", () => {
  expect(lineDiff("a\nb\nc", "a\nx\nc")).toEqual([
    { change: "same", text: "a" },
    { change: "removed", text: "b" },
    { change: "added", text: "x" },
    { change: "same", text: "c" },
  ]);
});

test("a new file is every line added", () => {
  expect(lineDiff(undefined, "a\nb\n")).toEqual([
    { change: "added", text: "a" },
    { change: "added", text: "b" },
  ]);
});

test("folds a long run of kept lines between changes, keeping two lines of context", () => {
  const before = ["x", ...Array.from({ length: 10 }, (_, i) => `k${String(i)}`), "y"].join("\n");
  const after = ["X", ...Array.from({ length: 10 }, (_, i) => `k${String(i)}`), "Y"].join("\n");
  expect(lineDiff(before, after)).toEqual([
    { change: "removed", text: "x" },
    { change: "added", text: "X" },
    { change: "same", text: "k0" },
    { change: "same", text: "k1" },
    { change: "folded", count: 6 },
    { change: "same", text: "k8" },
    { change: "same", text: "k9" },
    { change: "removed", text: "y" },
    { change: "added", text: "Y" },
  ]);
});
