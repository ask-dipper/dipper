// The templates people start an app from. They are in templates/, beside dipper/, since each is
// about one kind of business work and the core isn't. A release has both folders.
import { readdir, readFile } from "node:fs/promises";
import { makesAnalyses, type Person } from "../access/access.ts";
import { CommandError } from "../errors.ts";
import { MARKDOWN_PARTS, parseYaml } from "../parse.ts";
import { TemplateHeader, type TemplatePreview, type TemplateSummary } from "./schema.ts";

export const TEMPLATES_FOLDER = new URL("../../../../../templates/", import.meta.url);

export interface Template extends TemplateSummary {
  /** What Dipper does to build one, as Markdown. */
  readonly instructions: string;
}

/** Every template in the folder, sorted by title, with its front matter checked. */
export async function readTemplates(folder: URL): Promise<Template[]> {
  const entries = await readdir(folder, { withFileTypes: true });
  const templates = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map(async ({ name: id }) => {
        const file = `${id}/template.md`;
        const text = await readFile(new URL(file, folder), "utf8");
        const [, yaml = "", body = ""] = MARKDOWN_PARTS.exec(text) ?? [];
        return { id, ...parseYaml(TemplateHeader, yaml, file), instructions: body.trim() };
      }),
  );
  return templates.toSorted((a, b) => a.title.localeCompare(b.title, "en"));
}

let loaded: Promise<Template[]> | undefined;

/** The templates the person can use. Read once, since they change only with Dipper. */
export async function templatesFor(person: Person): Promise<Template[]> {
  loaded ??= readTemplates(TEMPLATES_FOLDER);
  return (await loaded).filter(({ kind }) => kind !== "notebook" || makesAnalyses(person));
}

export async function templateFor(person: Person, id: string): Promise<Template> {
  const template = (await templatesFor(person)).find((one) => one.id === id);
  if (template === undefined) {
    throw new CommandError(
      "not_found",
      `No template named ${id} is available here. Use app.template.list to find one.`,
    );
  }
  return template;
}

/** A template's picture, for a light or a dark page. */
export async function previewOf({ id }: Template, dark: boolean): Promise<TemplatePreview> {
  const file = new URL(`${id}/${dark ? "dark" : "light"}.webp`, TEMPLATES_FOLDER);
  return { type: "image/webp", base64: (await readFile(file)).toString("base64") };
}
