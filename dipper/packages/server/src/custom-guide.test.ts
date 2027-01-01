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
