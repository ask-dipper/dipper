import { expect, test } from "bun:test";
import { parse } from "yaml";
import { addMember } from "./write.ts";

const COUNT = { name: "artworks", type: "count" };

test("the first metric of a cube of dimensions only replaces its empty list", () => {
  const text = [
    "cubes:",
    "  - name: artworks",
    "    measures: []",
    "    dimensions:",
    "      - name: title",
    "",
  ].join("\n");

  const added = addMember(text, { cube: "artworks", list: "measures" }, COUNT);

  expect(parse(added)).toEqual({
    cubes: [{ name: "artworks", measures: [COUNT], dimensions: [{ name: "title" }] }],
  });
});
