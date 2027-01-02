import { expect, it } from "bun:test";
import { readYaml } from "./parse.ts";

it.each([
  ["a line YAML can't read", "a: [1"],
  ["an alias with no anchor", "a: *missing"],
  ["a merge of something that isn't a map", "%YAML 1.1\n---\na:\n  <<: 5\n"],
  [
    "aliases that grow without end",
    `a: &a [x, x]\nb: &b [${"*a, ".repeat(60)}]\nc: [${"*b, ".repeat(60)}]`,
  ],
])("gives %s as the file's problem, never a throw", (_what, text) => {
  expect(readYaml(text)).toEqual({ problems: [expect.any(String)] });
});
