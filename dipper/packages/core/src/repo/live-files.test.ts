import { afterEach, expect, setSystemTime, test } from "bun:test";
import { perFile, perFiles } from "./live-files.ts";

afterEach(() => {
  setSystemTime();
});

test("a value is worked out once for each file object, frozen, and a failure isn't kept", () => {
  let runs = 0;
  const lengths = perFile(({ text }) => {
    runs += 1;
    if (text === "bad") {
      throw new Error("bad file");
    }
    return text === "" ? undefined : { inner: [{ length: text.length }] };
  });
  const entry = { file: "a.yml", text: "abc" };
  const value = lengths(entry);
  expect(value).toEqual({ inner: [{ length: 3 }] });
  expect(lengths(entry)).toBe(value);
  expect(runs).toBe(1);
  expect(() => value?.inner.push({ length: 0 })).toThrow(TypeError);
  expect(Object.isFrozen(value?.inner[0])).toBe(true);
  // Another object with the same text, such as a draft's, shares nothing.
  expect(lengths({ ...entry })).not.toBe(value);

  const empty = { file: "b.yml", text: "" };
  runs = 0;
  expect([lengths(empty), lengths(empty), runs]).toEqual([undefined, undefined, 1]);
  const bad = { file: "c.yml", text: "bad" };
  expect(() => lengths(bad)).toThrow("bad file");
  expect(() => lengths(bad)).toThrow("bad file");
  expect(runs).toBe(3);
});

test("a value from several files is kept only for the same files in the same order", () => {
  let runs = 0;
  const joined = perFiles((files) => {
    runs += 1;
    return { text: files.map(({ text }) => text).join() };
  });
  const [a, b, c] = ["a", "b", "c"].map((text) => ({ file: `${text}.yml`, text }));
  if (a === undefined || b === undefined || c === undefined) {
    throw new Error("Three files were just made.");
  }
  const first = joined([a, b, c]);
  expect(joined([a, b, c])).toBe(first);
  expect(runs).toBe(1);
  for (const files of [[a, c, b], [a, b], [a, { ...b }, c], [b, c], []]) {
    expect(joined(files).text).toBe(files.map(({ text }) => text).join());
  }
  expect(runs).toBe(6);
});
