import { expect, it } from "bun:test";
import { parse, parseDocument } from "yaml";
import { withEntry } from "./files.ts";

it("adds an entry whose own YAML uses an anchor", () => {
  const entry = parseDocument("name: lines\nmeta: { key: &key [a, b] }\ntested: *key\n");
  const text = withEntry("models.yml", "models: []\n", {
    list: "models",
    name: "lines",
    node: () => entry.contents,
  });
  expect(parse(text)).toEqual({
    models: [{ name: "lines", meta: { key: ["a", "b"] }, tested: ["a", "b"] }],
  });
});
