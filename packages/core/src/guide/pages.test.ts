// The guide's pages (concept/guide.md): each has the same headings, names only commands Dipper
// has, and says who it is for as the commands themselves do.
import { describe, expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import { mayRun } from "../command.ts";
import { commands } from "../registry.ts";
import { builds, GUIDE_HEADINGS, guidePage, guidePages, reads } from "./pages.ts";

const ACCESS = `people:
  - { email: dev@acme.com, role: developer }
  - { email: maya@acme.com, role: editor, admin: true }
  - { email: sam@acme.com, role: viewer }
  - { email: support@dipper.dev, role: viewer, support: true }
`;
const person = (email: string) => findPerson(ACCESS, email);

describe("the guide's pages", () => {
  it("start with the overview and cover each step", async () => {
    expect((await guidePages()).map(({ name }) => name)).toEqual([
      "build-a-connector",
      "chat-settings",
      "connect-a-tool",
      "freshness",
      "how-dipper-builds-a-pipeline",
      "load-data",
      "make-it-chartable",
      "runs-and-the-queue",
      "schedules",
      "shape-tables",
      "when-something-goes-wrong",
    ]);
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
    const viewer = person("sam@acme.com");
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

  it("show a developers' page to the people who build, and not to an admin without the role", async () => {
    const [page] = (await guidePages()).filter((each) => each.for === "developers");
    expect(page).toBeDefined();
    if (page === undefined) {
      return;
    }
    expect(reads(page, person("dev@acme.com"))).toBe(true);
    expect(reads(page, person("support@dipper.dev"))).toBe(true);
    expect(reads(page, person("maya@acme.com"))).toBe(false);
    expect(reads(page, person("sam@acme.com"))).toBe(false);
    expect(builds(person("maya@acme.com"))).toBe(false);
  });

  it("refuse a file with no front matter", () => {
    expect(() => guidePage("loose", "# Loose\n")).toThrow("docs/guide/loose.md");
  });
});
