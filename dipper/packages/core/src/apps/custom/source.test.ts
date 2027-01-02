import { expect, it } from "bun:test";
import { importsOf, sourceProblems } from "./source.ts";

it("finds every way a file names a module", () => {
  expect(
    importsOf(`import "./style.css";
import React, { useState as state } from "react";
import * as d3 from 'd3'; import type { Row } from "@dipper/sdk";
import {
  BarChart, // the kit's own, not "recharts"
  /* and */ Legend,
} from "@dipper/kit";
export { total } from "./total.ts";
export * from "./rows.ts";
import{a}from"lodash-es";
const lazy = import("three");`),
  ).toEqual([
    "./style.css",
    "react",
    "d3",
    "@dipper/sdk",
    "@dipper/kit",
    "./total.ts",
    "./rows.ts",
    "lodash-es",
    "three",
  ]);
});

it("names a module once after an export with no semicolon", () => {
  expect(importsOf(`export default App\nimport b from "axios"`)).toEqual(["axios"]);
});

it("reads an import after a byte order mark, and one of a name with an accent", () => {
  expect(importsOf(`\uFEFFimport a from "axios";\nimport { Größe } from "./size.ts";`)).toEqual([
    "axios",
    "./size.ts",
  ]);
});

it("doesn't take the words on a page for an import", () => {
  const page = `export default function App() {
  return <p>Change from "old" to "new"</p>;
}
export const Note = () => <li>Rows imported from "csv" files</li>;
`;
  expect(sourceProblems("src/App.tsx", page)).toEqual([]);
});

it("reads a file of blank space or unfinished imports without hanging", () => {
  const size = 20_000;
  const started = performance.now();
  for (const text of [
    `import${" ".repeat(size)}`,
    "\n".repeat(size),
    "import a\n".repeat(size / 9),
    "import from ".repeat(size / 12),
    "import /*\n".repeat(size / 10),
    `import ${"from ".repeat(size / 5)}`,
  ]) {
    expect(importsOf(text)).toEqual([]);
  }
  expect(performance.now() - started).toBeLessThan(2000);
});
