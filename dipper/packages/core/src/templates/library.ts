// The templates people start an app from. They are in templates/, beside dipper/, since each is
// about one kind of business work and the core isn't. A release has both folders.
import { readdir, readFile } from "node:fs/promises";
import type { Person } from "../access/access.ts";
import { CommandError } from "../errors.ts";
import { MARKDOWN_PARTS, parseYaml } from "../parse.ts";
import { checkSkill, type Skill } from "../skills/file.ts";
import { canRun } from "../skills/repo.ts";
import { TemplateHeader, type TemplatePreview, type TemplateSummary } from "./schema.ts";

export const TEMPLATES_FOLDER = new URL("../../../../../templates/", import.meta.url);

export interface Template {
  readonly summary: TemplateSummary;
  /** The steps that build it. */
  readonly skill: Skill;
}

/** The built-in skill for each kind of app, which a template's steps leave the how to. */
const BUILD: Readonly<Record<TemplateSummary["kind"], string>> = {
  dashboard: "build-a-dashboard",
  spreadsheet: "build-a-spreadsheet",
  notebook: "build-a-notebook",
  tree: "build-a-driver-tree",
  custom: "build-a-custom-app",
  slides: "build-a-deck",
};

/** What every template's steps rely on: finding missing data, starting values and taking action. */
const SHARED = "SHARED.md";

async function readTemplate(folder: URL, id: string, shared: string): Promise<Template> {
  const file = `${id}/SKILL.md`;
  const text = await readFile(new URL(file, folder), "utf8");
  const { skill, problems } = checkSkill(`template-${id}`, text);
  if (skill === undefined) {
    throw new Error(`The ${id} template has problems: ${problems.join(" ")}`);
  }
  const [, yaml = ""] = MARKDOWN_PARTS.exec(text) ?? [];
  const { title, kind, teams, description, about } = parseYaml(TemplateHeader, yaml, file);
  return {
    summary: { id, skill: skill.name, title, kind, teams, description, about },
    skill: {
      ...skill,
      kind: "built-in",
      audience: kind === "notebook" ? "analysts" : "editors",
      builds: true,
      file: `dipper:templates/${file}`,
      instructions: `Build a new app from the “${title}” template. Load ${BUILD[kind]} with skill.get first, for how to build one.\n\n${skill.instructions}\n\n${shared}`,
    },
  };
}

/** Every template in the folder, sorted by title, with its file checked. */
export async function readTemplates(folder: URL): Promise<Template[]> {
  const [entries, shared] = await Promise.all([
    readdir(folder, { withFileTypes: true }),
    readFile(new URL(SHARED, folder), "utf8"),
  ]);
  const templates = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map(async ({ name }) => readTemplate(folder, name, shared)),
  );
  return templates.toSorted((a, b) => a.summary.title.localeCompare(b.summary.title, "en"));
}

let loaded: Promise<Template[]> | undefined;

/** The templates the person can use. Read once, since they change only with Dipper. */
export async function templatesFor(person: Person): Promise<Template[]> {
  loaded ??= readTemplates(TEMPLATES_FOLDER);
  return (await loaded).filter(({ skill }) => canRun(skill, person));
}

/**
 * The skill of that name that builds a template, if the person can use it. No list of skills has
 * these: people find them on the New app page, and every listed skill goes into each conversation.
 */
export async function templateSkill(person: Person, name: string): Promise<Skill | undefined> {
  return (await templatesFor(person)).find(({ skill }) => skill.name === name)?.skill;
}

export async function templateFor(person: Person, id: string): Promise<Template> {
  const template = (await templatesFor(person)).find(({ summary }) => summary.id === id);
  if (template === undefined) {
    throw new CommandError(
      "not_found",
      `No template named ${id} is available here. Use app.template.list to find one.`,
    );
  }
  return template;
}

/** A template's picture, for a light or a dark page. */
export async function previewOf(
  { summary: { id } }: Template,
  dark: boolean,
): Promise<TemplatePreview> {
  const file = new URL(`${id}/${dark ? "dark" : "light"}.webp`, TEMPLATES_FOLDER);
  return { type: "image/webp", base64: (await readFile(file)).toString("base64") };
}
