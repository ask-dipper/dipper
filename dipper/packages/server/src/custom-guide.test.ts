// The agent's guide to custom components, held to the code it describes: every example compiles
// with no notes, and each type it writes out is the one @dipper/component-sdk or @dipper/kit has.
import { readFile } from "node:fs/promises";
import { expect, it } from "bun:test";
import { codeTools } from "./code-tools.ts";

const GUIDE = new URL("../../../docs/guide/custom-component-sdk.md", import.meta.url);
const guide = await readFile(GUIDE, "utf8");

const blocks = (language: string): string[] =>
  [...guide.matchAll(new RegExp(`^\`\`\`${language}\\n([\\s\\S]*?)^\`\`\``, "gmu"))].flatMap(
    ([, code]) => code ?? [],
  );

const examples = blocks("tsx").map((code, index) => ({ index, code }));

it("has examples", () => {
  expect(examples.length).toBeGreaterThan(1);
});

it.each(examples)(
  "example $index compiles with no type or color problems",
  async ({ code }) => {
    const files = { "index.tsx": code };
    expect(await codeTools.checkCode(files)).toEqual([]);
    const bundle = await codeTools.bundleCustomApp({
      kind: "component",
      id: "weekly-sales",
      entry: "index.tsx",
      files,
    });
    expect(bundle.code.length).toBeGreaterThan(0);
  },
  60_000,
);

/** Each type the guide writes, by the module that has it. */
const TYPES = {
  sdk: [
    "Cell",
    "Row",
    "Column",
    "Dates",
    "Dataset",
    "NumberStyle",
    "Format",
    "Viewer",
    "SavedRecord",
    "FunctionResult",
    "Dipper",
  ],
  kit: ["Series", "ChartProps", "TooltipRow", "SliderProps"],
};

/** The guide's types, then a line for each that compiles only when it is the real one. */
function comparison(): string {
  const written = blocks("ts").join("\n");
  const functions = [...written.matchAll(/^function (\w+)/gmu)].flatMap(([, name]) => name ?? []);
  const values = [...written.matchAll(/^const (\w+)/gmu)].flatMap(([, name]) => name ?? []);
  const kitFrom = written.indexOf("type Series ");
  const pairs = [
    ["Props", "Props", "sdk.ComponentProps"],
    ...Object.entries(TYPES).flatMap(([from, names]) =>
      names.map((name) => [name, name, `${from}.${name}`]),
    ),
    ...functions.map((name) => {
      const from = written.indexOf(`function ${name}`) < kitFrom ? "sdk" : "kit";
      return [name, `Call<typeof ${name}>`, `Call<typeof ${from}.${name}>`];
    }),
    ...values.map((name) => [name, `typeof ${name}`, `typeof sdk.${name}`]),
    // Every function and value there is, and no other.
    [
      "functions",
      [...functions, ...values].map((name) => `"${name}"`).join(" | "),
      "keyof typeof sdk | keyof typeof kit",
    ],
  ];
  return [
    'import type { ReactNode } from "react";',
    'import type * as sdk from "@dipper/component-sdk";',
    'import type * as kit from "@dipper/kit";',
    written.replaceAll(/^(function|const) /gmu, "declare $1 "),
    // The keys too, since an object may leave out an optional one and still fit.
    "type Fits<A, B> = [A, keyof A] extends [B, keyof B] ? true : false;",
    "type Same<A, B, Name> = [Fits<A, B>, Fits<B, A>] extends [true, true] ? Name : false;",
    "type Call<F> = F extends (first: infer A, ...rest: infer B) => infer R ? { a: A; keys: keyof A; b: B; r: R } : never;",
    // The error then says which: Type 'false' does not satisfy the constraint '"Column"'.
    "type Is<Name, T extends Name> = T;",
    ...pairs.map(([name = "", guides = "", real = ""], index) => {
      const said = JSON.stringify(name);
      return `export type Pair${String(index)} = Is<${said}, Same<${guides}, ${real}, ${said}>>;`;
    }),
  ].join("\n");
}

it("writes the types and functions as they are", async () => {
  expect(await codeTools.checkCode({ "index.ts": comparison() })).toEqual([]);
}, 60_000);
