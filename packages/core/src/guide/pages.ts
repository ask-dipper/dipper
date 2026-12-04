// The guide: Dipper's own pages for the people who use it, in docs/guide (concept/guide.md). Each
// page says what a step gives, who can do it, its steps, what changes, and what to do when it goes
// wrong. They ship with Dipper, so every client has them, and the agent reads the same pages people
// do. A page for developers is shown only to the people who build.
import { readdir, readFile } from "node:fs/promises";
import Type, { type Static } from "typebox";
import { hasRole, type Person } from "../access/access.ts";
import { checkYaml } from "../parse.ts";

const FOLDER = new URL("../../../../docs/guide/", import.meta.url);

const FrontMatter = Type.Object(
  {
    title: Type.String({ minLength: 1 }),
    for: Type.Enum(["everyone", "developers"]),
    commands: Type.Array(Type.String()),
  },
  { additionalProperties: false },
);

/** Who a page is for: everyone, or the people who build. */
type GuideReader = Static<typeof FrontMatter>["for"];

/** One page of the guide. */
export interface GuidePage {
  /** Its file's name without .md, such as load-data. */
  readonly name: string;
  readonly title: string;
  readonly for: GuideReader;
  /** The commands its steps use. */
  readonly commands: readonly string[];
  /** The page without its front matter, as Markdown. */
  readonly text: string;
}

/** The headings every page has, in order. */
export const GUIDE_HEADINGS: readonly string[] = [
  "What you get",
  "Who can do it",
  "Steps",
  "What changes and where",
  "If it goes wrong",
];

const SPLIT = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/;

/** A page from its file's text. Throws for a file that isn't a page, which the tests prevent. */
export function guidePage(name: string, file: string): GuidePage {
  const [, yaml = "", body = ""] = SPLIT.exec(file) ?? [];
  const checked = checkYaml(FrontMatter, yaml);
  if ("problems" in checked) {
    throw new Error(`docs/guide/${name}.md: ${checked.problems.join(" ")}`);
  }
  return { name, ...checked.value, text: body.trim() };
}

let loaded: Promise<GuidePage[]> | undefined;

/** Every page, sorted by name. Read once, since they change only with Dipper. */
export async function guidePages(): Promise<GuidePage[]> {
  loaded ??= readdir(FOLDER).then(async (files) =>
    Promise.all(
      files
        .filter((file) => file.endsWith(".md"))
        .toSorted()
        .map(async (file) =>
          guidePage(file.slice(0, -3), await readFile(new URL(file, FOLDER), "utf8")),
        ),
    ),
  );
  return loaded;
}

/** Whether the person builds: a developer, or Dipper's support account. */
export function builds(person: Person): boolean {
  return hasRole(person, "developer") || person.support;
}

/** Whether the page is shown to the person. */
export function reads(page: GuidePage, person: Person): boolean {
  return page.for === "everyone" || builds(person);
}

/** Where a page's file is in Dipper's code, as guide.get names it. */
export function guideFile(name: string): string {
  return `dipper:docs/guide/${name}.md`;
}
