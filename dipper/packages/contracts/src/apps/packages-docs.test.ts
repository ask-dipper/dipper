import { packagesMarkdown } from "./packages.ts";
import { readFile } from "node:fs/promises";
import { expect, it } from "bun:test";

it("lists in the guide the packages Dipper supplies", async () => {
  const page = await readFile(
    new URL("../../../../docs/guide/custom-code-packages.md", import.meta.url),
    "utf8",
  );
  expect(page.slice(page.indexOf("## The list") + "## The list".length).trim()).toBe(
    packagesMarkdown().trim(),
  );
});
