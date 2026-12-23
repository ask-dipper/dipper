// The guide: Dipper's own pages for the people who use it, in docs/guide (concept/guide.md). Each
// page opens with what the reader gets, then uses the headings its own tasks need. They ship with Dipper, so every client has them, and the agent reads the same pages people
// do. A page for developers is shown only to the people who build.
import { readdir, readFile } from "node:fs/promises";
import Type, { type Static, type TSchema } from "typebox";
import { hasRole, type Person } from "../access/access.ts";
import { MARKDOWN_PARTS, parseYaml } from "../parse.ts";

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

/** Every Markdown page in the folder, sorted by name, with its front matter checked. */
export async function markdownPages<const T extends TSchema>(
  folder: URL,
  frontMatter: T,
): Promise<{ name: string; header: Static<T>; text: string }[]> {
  const files = (await readdir(folder)).filter((file) => file.endsWith(".md")).toSorted();
  return Promise.all(
    files.map(async (file) => {
      const text = await readFile(new URL(file, folder), "utf8");
      const [, yaml = "", body = ""] = MARKDOWN_PARTS.exec(text) ?? [];
      const header = parseYaml(frontMatter, yaml, file);
      return { name: file.slice(0, -3), header, text: body.trim() };
    }),
  );
}

let loaded: Promise<GuidePage[]> | undefined;

/** Every page, sorted by name. Read once, since they change only with Dipper. */
export async function guidePages(): Promise<GuidePage[]> {
  loaded ??= markdownPages(FOLDER, FrontMatter).then((pages) =>
    pages.map(({ name, header, text }) => ({ name, ...header, text })),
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

/** Where a page's file is in Dipper's code, as docs.get names it. */
export function guideFile(name: string): string {
  return `dipper:docs/guide/${name}.md`;
}
