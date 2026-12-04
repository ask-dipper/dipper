import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { brandContextWarnings, readBrandContext } from "./brand-context.ts";

describe("readBrandContext", () => {
  it("reads context.md, and finds none in a repo without it or with a blank one", async () => {
    const repoDir = await mkdtemp(join(tmpdir(), "dipper-context-"));
    await expect(readBrandContext(repoDir)).resolves.toBeUndefined();
    await writeFile(join(repoDir, "context.md"), "  \n");
    await expect(readBrandContext(repoDir)).resolves.toBeUndefined();
    await writeFile(join(repoDir, "context.md"), "Acme sells outdoor apparel.\n");
    await expect(readBrandContext(repoDir)).resolves.toBe("Acme sells outdoor apparel.\n");
  });
});

describe("brandContextWarnings", () => {
  it("passes words with no numbers Dipper can calculate", () => {
    const text =
      'Acme sells outdoor apparel online and through about 40 stockists. "The drop" is the release on the first Thursday of 2026.';
    expect(brandContextWarnings(text)).toEqual([]);
  });

  it("warns about each percentage and amount of money", () => {
    const text =
      "Wholesale is 40% of revenue, and 12.5 percent of orders use a code. AOV is $85, and a stockist orders 1,200 USD at a time.";
    expect(brandContextWarnings(text)).toEqual([
      'It states "40%", "12.5 percent". Percentages go stale and compete with queries, so leave numbers Dipper can calculate to its metrics.',
      'It states "$85", "1,200 USD". Amounts of money go stale and compete with queries, so leave numbers Dipper can calculate to its metrics.',
    ]);
  });

  it("warns past about 1,000 words", () => {
    expect(brandContextWarnings("word ".repeat(1000))).toEqual([]);
    expect(brandContextWarnings("word ".repeat(1001))).toEqual([
      "It has 1001 words. Keep it to about 1000, since every agent reads it with every turn.",
    ]);
  });
});
