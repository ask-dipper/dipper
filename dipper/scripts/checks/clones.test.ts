import { expect, test } from "bun:test";
import { copiesIn } from "./clones.ts";

const APP = `import { readApp } from "./read.ts";

export async function openApp(id: string, dir: string): Promise<string> {
  const app = await readApp(dir, id);
  if (app === undefined) {
    throw new Error("No app " + id);
  }
  return app.title.trim();
}
`;

const HUB = `import { readHub } from "../hubs/read.ts";
import { other } from "./other.ts";

export async function openHub(hubId: string, root: string): Promise<string> {
  const hub = await readHub(root, hubId);
  if (hub === undefined) {
    throw new Error("No hub here: " + hubId);
  }
  return hub.title.trim();
}
`;

const DIFFERENT = `export function total(values: number[]): number {
  let sum = 0;
  for (const value of values) {
    sum += value;
  }
  return sum;
}
`;

test("names a copy whose names, strings, and imports differ", () => {
  const files = new Map([
    ["a/app.ts", APP],
    ["b/hub.ts", HUB],
    ["c/total.ts", DIFFERENT],
  ]);
  expect(copiesIn(files, 30)).toEqual([
    "a/app.ts:3-9 and b/hub.ts:4-10 share the same code with different names. Move it into one function both call.",
  ]);
});

test("leaves out a file that repeats itself", () => {
  expect(
    copiesIn(new Map([["a/app.ts", `${APP}\n${APP.replace(/^import.*$/m, "")}`]]), 30),
  ).toEqual([]);
});

test("leaves out short runs, interfaces, and type aliases", () => {
  expect(
    copiesIn(
      new Map([
        ["a/app.ts", APP],
        ["b/hub.ts", HUB],
      ]),
      200,
    ),
  ).toEqual([]);
  const types = "interface Api {\n  get: (id: string) => Promise<string>;\n}\ntype Id = string;\n";
  expect(
    copiesIn(
      new Map([
        ["a.ts", types],
        ["b.ts", types],
      ]),
      1,
    ),
  ).toEqual([]);
});

test("counts exactly one window and keeps operators and literal kinds distinct", () => {
  const files = new Map([
    ["a.ts", "const total = cost + 3;"],
    ["b.ts", "const next = index + 1n;"],
    ["c.ts", "const prior = index - 1;"],
    ["d.ts", 'const label = key + "s";'],
  ]);
  expect(copiesIn(files, 7)).toEqual([
    "a.ts:1-1 and b.ts:1-1 share the same code with different names. Move it into one function both call.",
  ]);
  expect(copiesIn(files, 8)).toEqual([]);
});

test("matches renamed JSX tags and text but distinguishes an expression", () => {
  const files = new Map([
    ["a.tsx", "const page = <p>Don't stop</p>;"],
    ["b.tsx", "const heading = <strong>Continue</strong>;"],
    ["c.tsx", "const title = <strong>{label}</strong>;"],
  ]);
  expect(copiesIn(files, 12)).toEqual([
    "a.tsx:1-1 and b.tsx:1-1 share the same code with different names. Move it into one function both call.",
  ]);
});
