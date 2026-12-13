// The guide's pages (concept/guide.md): each has the same headings, names only commands Dipper
// has, and says who it is for as the commands themselves do.
import { describe, expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import { mayRun } from "../command.ts";
import { commands } from "../registry.ts";
import { GUIDE_HEADINGS, guidePage, guidePages } from "./pages.ts";

const viewer = findPerson("people:\n  - { email: sam@acme.com, role: viewer }\n", "sam@acme.com");

describe("the guide's pages", () => {
  it("includes the Discover and Context guides", async () => {
    const names = (await guidePages()).map(({ name }) => name);
    expect(names).toContain("discover");
    expect(names).toContain("context");
  });

  it("each have the same headings, in order, under their title", async () => {
    const pages = await guidePages();
    const found = pages.map((page) => ({
      name: page.name,
      titled: page.text.startsWith(`# ${page.title}\n`),
      headings: [...page.text.matchAll(/^## (.+)$/gmu)].map(([, heading]) => heading),
    }));
    expect(found).toEqual(
      pages.map(({ name }) => ({ name, titled: true, headings: [...GUIDE_HEADINGS] })),
    );
  });

  it("name only commands Dipper has, and every command they name in their text", async () => {
    const known = new Set(commands.map(({ name }) => name));
    const pages = await guidePages();
    const found = pages.map((page) => ({
      name: page.name,
      unknown: page.commands.filter((name) => !known.has(name)),
      unlisted: [...page.text.matchAll(/`([a-z_]+(?:\.[a-z_]+)+)`/gu)]
        .map(([, name = ""]) => name)
        .filter((name) => known.has(name) && !page.commands.includes(name)),
    }));
    expect(found).toEqual(pages.map(({ name }) => ({ name, unknown: [], unlisted: [] })));
  });

  it("are for everyone only when a viewer may run a command they name", async () => {
    const byName = new Map(commands.map((command) => [command.name, command]));
    const closed = (await guidePages())
      .filter((page) => page.for === "everyone" && page.commands.length > 0)
      .filter(
        (page) =>
          !page.commands.some((name) => {
            const command = byName.get(name);
            return command !== undefined && mayRun(viewer, command);
          }),
      )
      .map(({ name }) => name);
    expect(closed).toEqual([]);
  });

  it("refuse a file with no front matter", () => {
    expect(() => guidePage("loose", "# Loose\n")).toThrow("docs/guide/loose.md");
  });
});
