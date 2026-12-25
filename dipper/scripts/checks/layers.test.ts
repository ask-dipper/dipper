import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "bun:test";
import { EXCEPTIONS, LAYERS, type LayerException } from "../../packages/core/layers.ts";
import { ROOT } from "./files.ts";
import { importsOf, layerProblems } from "./layers.ts";

const WHY = "Made up for this test.";
const LAYERING = [
  { name: "base", why: WHY, areas: ["errors.ts", "kernel/"] },
  { name: "data", why: WHY, areas: ["cube/", "marts/", "model/"] },
  { name: "apps", why: WHY, areas: ["apps/"] },
  { name: "whole", why: WHY, areas: ["command.ts"] },
  { name: "commands", why: WHY, areas: ["commands/"] },
];
/** A tree with a file in every area, whose imports all point down. */
const CLEAN = {
  "errors.ts": "export const problem = 1;",
  "kernel/command.ts": 'import { problem } from "../errors.ts";',
  "cube/client.ts": 'import { problem } from "../errors.ts";',
  "marts/list.ts": 'import type { Client } from "../cube/client.ts";',
  "model/model.ts": 'import { list } from "../marts/list.ts";',
  "apps/app.ts": 'import { read } from "../model/model.ts";\nimport { ops } from "./ops/ops.ts";',
  "apps/ops/ops.ts": 'import type { App } from "../app.ts";',
  "command.ts": 'import type { App } from "./apps/app.ts";',
  "commands/apps.ts": 'import { defineCommand } from "../command.ts";',
};

/** What the check says of the clean tree with these files added or replaced. */
const problemsWith = (
  files: Readonly<Record<string, string>>,
  exceptions: readonly LayerException[] = [],
): string[] => layerProblems(new Map(Object.entries({ ...CLEAN, ...files })), LAYERING, exceptions);

/** Each problem up to its first comma, which names the files of an import that points up. */
const startsOf = (problems: readonly string[]) => problems.map((each) => each.split(",")[0]);

test("imports that point down, or stay in their own area, pass", () => {
  expect(problemsWith({})).toEqual([]);
});

test.each([
  ['import { a } from "../b/b.ts";', false],
  ['import type { A } from "../b/b.ts";', true],
  // Node still loads the file for this one.
  ['import { type A } from "../b/b.ts";', false],
  ['import "../b/b.ts";', false],
  ['export { a } from "../b/b.ts";', false],
  ['export * from "../b/b.ts";', false],
  ['export type { A } from "../b/b.ts";', true],
  ['const load = async () => (await import("../b/b.ts")).a;', false],
  ["const load = async () => import(`../b/b.ts`);", false],
  ['type A = import("../b/b.ts").A;', true],
  ['declare module "../b/b.ts" { interface A { b: 1 } }', true],
  ['import type { A } from "../b/b.ts";\nimport { a } from "../b/b.ts";', false],
  ['import { a } from "../b/b.ts";\nimport type { A } from "../b/b.ts";', false],
])("%s is found", (text, typeOnly) => {
  expect(importsOf("a/a.ts", text)).toEqual([{ from: "a/a.ts", to: "b/b.ts", typeOnly }]);
});

test.each([
  'import { readFileSync } from "node:fs";',
  'import { App } from "@dipper/contracts";',
  'import { tempFolder } from "../../../../scripts/test/temp-folder.ts";',
  '// import { a } from "../b/b.ts";',
  "const text = 'import { a } from \"../b/b.ts\"';",
  "export const a = 1;",
])("%s is not an import inside src/", (text) => {
  expect(importsOf("a/a.ts", text)).toEqual([]);
});

test("an import of a higher layer fails, and says what to do", () => {
  expect(problemsWith({ "cube/client.ts": 'import { app } from "../apps/app.ts";' })).toEqual([
    "cube/client.ts imports apps/app.ts, which points up from the data layer to the apps layer. " +
      "Move the shared piece down, or take what the code needs as a parameter. " +
      "Only the user adds an exception to packages/core/layers.ts.",
  ]);
});

test.each([
  ['import type { App } from "../apps/app.ts";', "cube/client.ts imports types from apps/app.ts"],
  ['const load = () => import("../apps/app.ts");', "cube/client.ts imports apps/app.ts"],
])("%s fails in a lower layer", (text, says) => {
  expect(startsOf(problemsWith({ "cube/client.ts": text }))).toEqual([says]);
});

test("a loop inside a layer fails, and names the fewest imports that close it", () => {
  const problems = problemsWith({
    "cube/client.ts": 'import { read } from "../model/model.ts";',
    "cube/more.ts": 'import { read } from "../model/model.ts";',
    "marts/more.ts": 'import type { Client } from "../cube/client.ts";',
  });
  expect(problems).toEqual([
    "cube/ -> model/ -> marts/ -> cube/ is a loop in the data layer. The fewest imports that " +
      "close it: model/model.ts -> marts/list.ts. " +
      "Move the shared piece down, or take what the code needs as a parameter.",
  ]);
});

test("every loop in a layer is named", () => {
  const problems = problemsWith({
    "cube/client.ts": 'import { list } from "../marts/list.ts";',
    "marts/more.ts": 'import { read } from "../model/model.ts";',
  });
  expect(problems.map((problem) => problem.split(" is a loop")[0])).toEqual([
    "cube/ -> marts/ -> cube/",
    "marts/ -> model/ -> marts/",
  ]);
});

test("any layer may import the types of command.ts, and only higher ones its code", () => {
  const type = 'import type { Context } from "../command.ts";';
  expect(problemsWith({ "kernel/command.ts": type, "apps/more.ts": type })).toEqual([]);
  const run = { "apps/more.ts": 'import { defineCommand } from "../command.ts";' };
  expect(problemsWith(run)).toEqual([
    "apps/more.ts runs code from command.ts, but the layers below whole may import only its " +
      "types. Import the command machinery from kernel/, or take what the code needs as a " +
      "parameter. Only the user adds an exception to packages/core/layers.ts.",
  ]);
});

test("command.ts may not pass on what another file holds", () => {
  const text = 'export type { App } from "./apps/app.ts";';
  expect(problemsWith({ "command.ts": text })).toEqual([
    "command.ts exports what ./apps/app.ts holds, which lets any layer reach it. " +
      "Import it from that file instead.",
  ]);
});

test("an area in no layer fails, once", () => {
  const problems = problemsWith({
    "maps/draw.ts": 'import { app } from "../apps/app.ts";',
    "maps/zoom.ts": "",
    "clock.ts": "",
  });
  expect(problems).toEqual([
    "packages/core/src/clock.ts is in no layer. Add it to one in packages/core/layers.ts.",
    "packages/core/src/maps/ is in no layer. Add it to one in packages/core/layers.ts.",
  ]);
});

test("a listed area that doesn't exist, or is listed twice, fails", () => {
  const layers = [...LAYERING, { name: "entry", why: WHY, areas: ["commands/", "gone/"] }];
  expect(layerProblems(new Map(Object.entries(CLEAN)), layers, [])).toEqual([
    "packages/core/layers.ts lists gone/, which isn't in packages/core/src/. Remove it from the list.",
    "packages/core/layers.ts lists commands/ twice. Keep it in one layer.",
  ]);
});

test("an exception covers its exact import, and fails once nothing needs it", () => {
  const exception = { from: "cube/client.ts", to: "apps/app.ts", why: WHY };
  const up = 'import { app } from "../apps/app.ts";';
  expect(problemsWith({ "cube/client.ts": up }, [exception])).toEqual([]);
  const others = {
    "cube/client.ts": `${up}\nimport { ops } from "../apps/ops/ops.ts";`,
    "cube/more.ts": up,
  };
  expect(startsOf(problemsWith(others, [exception]))).toEqual([
    "cube/client.ts imports apps/ops/ops.ts",
    "cube/more.ts imports apps/app.ts",
  ]);
  const unneeded = (from: string, to: string) =>
    `packages/core/layers.ts no longer needs its exception for ${from} -> ${to}. Remove it.`;
  expect(problemsWith({}, [exception])).toEqual([unneeded("cube/client.ts", "apps/app.ts")]);
  expect(problemsWith({}, [{ from: "apps/app.ts", to: "model/model.ts", why: WHY }])).toEqual([
    unneeded("apps/app.ts", "model/model.ts"),
  ]);
});

test("each layer and exception has a reason, and each exception names real files", () => {
  for (const { why } of [...LAYERS, ...EXCEPTIONS]) {
    expect(why.length).toBeGreaterThan(10);
  }
  for (const file of EXCEPTIONS.flatMap(({ from, to }) => [from, to])) {
    expect(existsSync(resolve(ROOT, "packages/core/src", file))).toBe(true);
  }
});
