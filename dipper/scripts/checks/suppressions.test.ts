import { describe, expect, test } from "bun:test";
import { compare, countSuppressions } from "./suppressions.ts";

describe("countSuppressions", () => {
  test.each([
    ["// eslint-disable-next-line no-console -- reason", 1],
    ["/* eslint-disable */", 1],
    ["// oxlint-disable-next-line no-console -- reason", 1],
    ["// biome-ignore lint/suspicious/noExplicitAny: reason", 1],
    ["// @ts-expect-error reason", 1],
    ["// @ts-ignore", 1],
    ["x = 1  # noqa: E501", 1],
    ["x: int = y  # type: ignore[assignment]", 1],
    ["x = y  # pyright: ignore[reportUnknownMemberType]", 1],
    ["# fmt: off", 1],
    ["// prettier-ignore", 1],
    ['test.skip("x", () => {});', 1],
    ['it.only("x", () => {});', 1],
    ['describe.concurrent.skip("x", () => {});', 1],
    ['test.todo("x");', 1],
    ["test.skipIf(isCI)('x', () => {})", 1],
    ["@pytest.mark.skip(reason='x')", 1],
    ["@pytest.mark.xfail", 1],
    ["pytest.skip('x')", 1],
    ['test("x", () => {}); // eslint-disable-line\n// @ts-expect-error y', 2],
  ])("%s counts %i", (text, count) => {
    expect(countSuppressions(text)).toBe(count);
  });

  test.each([
    'test("skips nothing", () => {});',
    "const skip = items.skip;",
    "import pytest",
    "# A comment that mentions noqa without the marker",
  ])("%s counts 0", (text) => {
    expect(countSuppressions(text)).toBe(0);
  });
});

describe("compare", () => {
  test("passes when every file is within its allowance", () => {
    expect(compare(new Map([["a.ts", 2]]), { "a.ts": 2 })).toEqual([]);
  });

  test("fails when a file has more suppressions than allowed", () => {
    expect(compare(new Map([["a.ts", 1]]), {})).toEqual<unknown>([
      expect.stringContaining("a.ts switches a check off 1 times, but suppressions.json allows 0."),
    ]);
  });

  test("fails when an allowance is higher than the file needs", () => {
    expect(compare(new Map(), { "gone.ts": 1 })).toEqual([
      "gone.ts now needs 0 of its 1 allowed. Run `pnpm fix`.",
    ]);
  });
});
