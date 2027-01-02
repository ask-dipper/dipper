// The agent's guide to custom code, held to the code it describes: every example compiles
// with no notes, and each type it writes out is the one @dipper/sdk or @dipper/kit has.
import { readFile } from "node:fs/promises";
import { expect, it } from "bun:test";
import { codeTools } from "./code-tools.ts";
import { TOKENS } from "./custom-styles.ts";

const GUIDE = new URL("../../../docs/guide/custom-code-sdk.md", import.meta.url);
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

/** Tokens for Dipper's own pages, which the guide leaves out. */
const OWN =
  /^--theme-(?:accent-(?:coral|tangerine|forest|ocean|grape|graphite)|bubble|bird|cheer|water|band|reed|workbook)/u;

it("lists every design token with its value in each mode", async () => {
  const css = (await readFile(TOKENS, "utf8")).replaceAll(/\/\*[\s\S]*?\*\//gu, "");
  const valuesIn = (mode: string): Map<string, string> => {
    const start = css.indexOf(`[data-preview-colors="${mode}"]`);
    const block = css.slice(start, css.indexOf("}", start));
    return new Map(
      [...block.matchAll(/(--theme-[\w-]+):\s*([^;]+);/gu)].map(([, name = "", value = ""]) => [
        name,
        value.replaceAll(/\s+/gu, " "),
      ]),
    );
  };
  const dark = valuesIn("dark");
  const defined = [...valuesIn("light")]
    .filter(([name]) => !OWN.test(name))
    .map(([name, value]) => [name, value, dark.get(name) ?? "Same"]);
  const listed = [
    ...guide.matchAll(/^\| `(--theme-[\w-]+)`\s*\| `([^`]+)`\s*\| (?:`([^`]+)`|Same)\s*\|/gmu),
  ].map(([, name, light, other = "Same"]) => [name, light, other]);
  expect(defined.length).toBeGreaterThan(40);
  expect(listed).toEqual(defined);
});
