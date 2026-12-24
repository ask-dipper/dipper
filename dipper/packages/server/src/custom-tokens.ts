// Notes on tokens a component names that Dipper doesn't have (concept/custom-components.md#look). A
// browser gives no error for one: the color is only missing, or black on a canvas.
import { readFile } from "node:fs/promises";
import { listed } from "@dipper/core";
import { TOKENS } from "./custom-styles.ts";

// A name cut short by a template, such as var(--theme-series-${slot}), isn't read as one.
const USED = /var\(\s*(--theme-[\w-]+)\s*[,)]/gu;
const DEFINED = /(--theme-[\w-]+)["']?\s*:/gu;

const namesIn = (text: string, pattern: RegExp): string[] =>
  [...text.matchAll(pattern)].flatMap(([, name]) => (name === undefined ? [] : [name]));

export async function tokenNotes(files: Readonly<Record<string, string>>): Promise<string[]> {
  const code = Object.entries(files).filter(([path]) => /\.(?:tsx|ts|jsx|js|css)$/u.test(path));
  const texts = [await readFile(TOKENS, "utf8"), ...code.map(([, text]) => text)];
  const known = new Set(texts.flatMap((text) => namesIn(text, DEFINED)));
  return code.flatMap(([path, text]) => {
    const missing = [...new Set(namesIn(text, USED))].filter((name) => !known.has(name));
    return missing.length === 0
      ? []
      : [
          `${path} uses ${listed(missing)}, which ${missing.length === 1 ? "isn't a Dipper token, so it has" : "aren't Dipper tokens, so they have"} no color. Use var(--theme-card) for the card's background, var(--theme-popover) for a tooltip's, var(--theme-sunken) for fills, var(--theme-text), var(--theme-text-2) and var(--theme-text-3) for words, and var(--theme-border) or var(--theme-border-faint) for lines.`,
        ];
  });
}
