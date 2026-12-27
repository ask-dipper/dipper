import { expect, it } from "bun:test";
import { commands } from "../registry.ts";
import { guidePages } from "./pages.ts";

const known = new Set(commands.map(({ name }) => name));

it("lists only commands that exist", async () => {
  const pages = await guidePages();
  const unknown = pages.flatMap((page) =>
    page.commands.filter((name) => !known.has(name)).map((name) => `${page.name}: ${name}`),
  );
  expect(unknown).toEqual([]);
});

it("lists every command a page's text uses", async () => {
  const pages = await guidePages();
  const unlisted = pages.flatMap((page) => {
    const words = new Set(page.text.match(/\b[a-z_]+(?:\.[a-z_]+)+\b/gu));
    return [...words]
      .filter((word) => known.has(word) && !page.commands.includes(word))
      .map((name) => `${page.name}: ${name}`);
  });
  expect(unlisted).toEqual([]);
});
