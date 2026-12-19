// The guide's pages (concept/guide.md): each opens with a paragraph under its title, names only commands Dipper
// has, and says who it is for as the commands themselves do.
import { describe, expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import { mayRun } from "../command.ts";
import { commands } from "../registry.ts";
import { guidePage, guidePages } from "./pages.ts";

const viewer = findPerson("people:\n  - { email: sam@acme.com, role: viewer }\n", "sam@acme.com");

describe("the guide's pages", () => {
  it("keeps Context available without links to retired catalogue guides", async () => {
    const names = (await guidePages()).map(({ name }) => name);
    for (const page of ["discover", "app-templates", "questions", "collections", "examples"]) {
      expect(names).not.toContain(page);
    }
    expect(names).toContain("context");
  });

  it("each open with a paragraph under their title, before any heading of their own", async () => {
    const pages = await guidePages();
    const found = pages.map((page) => ({
      name: page.name,
      opens: /^[\p{L}“]/u.test(page.text.slice(`# ${page.title}\n\n`.length)),
      titled: page.text.startsWith(`# ${page.title}\n\n`),
    }));
    expect(found).toEqual(pages.map(({ name }) => ({ name, opens: true, titled: true })));
  });

  it("list real commands in the agent annotations and keep them out of the shared instructions", async () => {
    const known = new Set(commands.map(({ name }) => name));
    for (const page of await guidePages()) {
      expect(
        page.commands.filter((name) => !known.has(name)),
        page.name,
      ).toEqual([]);
      const inline = page.text.match(/\b[a-z_]+(?:\.[a-z_]+)+\b/gu) ?? [];
      expect(
        inline.filter((name) => known.has(name)),
        page.name,
      ).toEqual([]);
    }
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
