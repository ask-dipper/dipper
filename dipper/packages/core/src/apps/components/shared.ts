// The components everyone here shares (concept/custom-components.md#sharing-one): files in the client
// repo's components/<name>/ folder. An app's card names one, and always draws the newest published.
import { CodePath, SHARED_ENTRY, type App } from "@dipper/contracts";
import { Value } from "typebox/value";
import type { Context } from "../../command.ts";
import { seesDraft } from "../../drafts/authored.ts";
import { CommandError } from "../../errors.ts";
import type { FileReport } from "../../repo/files.ts";
import { filesUnder } from "../custom/files.ts";
import { codeOf, customCards, type CodeFiles } from "./code.ts";
import { cardProblems, declaredOptions, fileProblems } from "./review.ts";
import type { SharedComponent } from "./schema.ts";
import { componentDrafts } from "./stored.ts";

const WORKSPACE = "workspace.";
const FOLDER = "components";
const FILE = /^components\/([a-z][a-z0-9_]{0,63})\/(.+)$/;

/** The component's file in the client repo. */
export const componentFile = (name: string, path: string): string =>
  `${FOLDER}/${name.slice(WORKSPACE.length)}/${path}`;

const isFile = (path: string): boolean => Value.Check(CodePath, FILE.exec(path)?.[2]);

/** The published components, by name. */
export async function publishedComponents(repoDir: string): Promise<SharedComponent[]> {
  const found = new Map<string, Record<string, string>>();
  for (const [file, text] of Object.entries(await filesUnder(repoDir, [FOLDER], isFile))) {
    const [, name = "", path = ""] = FILE.exec(file) ?? [];
    found.set(name, { ...found.get(name), [path]: text });
  }
  return [...found]
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, files]) => ({ name: `${WORKSPACE}${name}`, files }));
}

/** The published components, with each draft the person may see in place of its own. */
async function visibleComponents(context: Context): Promise<SharedComponent[]> {
  const drafts = (await componentDrafts.every(context)).filter((kept) => seesDraft(context, kept));
  const drafted = new Set(drafts.map(({ name }) => name));
  const published = await publishedComponents(context.repoDir);
  return [
    ...published.filter(({ name }) => !drafted.has(name)),
    ...drafts.map(({ definition }) => definition),
  ];
}

/** The shared component, or not_found. With draft, a draft the person may see comes first. */
export async function findComponent(
  context: Context,
  name: string,
  draft = false,
): Promise<SharedComponent> {
  const all = draft ? await visibleComponents(context) : await publishedComponents(context.repoDir);
  const found = all.find((each) => each.name === name);
  if (found === undefined) {
    throw new CommandError(
      "not_found",
      `There is no ${draft ? "" : "published "}component named ${name}. See them with app.component.list.`,
    );
  }
  return found;
}

/** The components' files as one app's code holds them, such as workspace.bubbles/index.tsx. */
const codeIn = (components: readonly SharedComponent[]): CodeFiles =>
  Object.fromEntries(
    components.flatMap(({ name, files }) =>
      Object.entries(files).map(([path, text]) => [`${name}/${path}`, text]),
    ),
  );

/** The code of every shared component, as the person's drafts of apps read it. */
export const visibleCode = async (context: Context): Promise<CodeFiles> =>
  codeIn(await visibleComponents(context));

const usesShared = (app: App): boolean =>
  customCards(app).some(({ shared }) => shared !== undefined);

/** The published code of the shared components, for an app that uses any. */
export const publishedCode = async (repoDir: string, app: App): Promise<CodeFiles> =>
  usesShared(app) ? codeIn(await publishedComponents(repoDir)) : {};

/** What stops the app's shared components, as published for everyone, from drawing. */
export async function publishedComponentProblems(app: App, repoDir: string): Promise<string[]> {
  const files = await publishedCode(repoDir, app);
  return customCards(app).flatMap((card) => {
    if (card.shared === undefined) {
      return [];
    }
    const code = codeOf(files, card);
    return Object.hasOwn(code, card.entry)
      ? cardProblems(app, card.card, code)
      : [
          `${card.card.id} is drawn by ${card.shared}, which isn't published. Publish the component first, with draft.publish.`,
        ];
  });
}

/** The opening comment, whose lines say what the component draws. */
const OPENING = /^\s*(?:\/\*+([^]*?)\*\/|((?:[ \t]*\/\/[^\n]*(?:\n|$))+))/;

/** What the component says it draws, or an empty text when it doesn't. */
export function descriptionOf({ files }: Pick<SharedComponent, "files">): string {
  const [, block, lines] = OPENING.exec(files[SHARED_ENTRY] ?? "") ?? [];
  return (block ?? lines ?? "")
    .split("\n")
    .map((line) => line.replace(/^\s*(?:\/\/+|\*+)?\s*/, "").trim())
    .filter((line) => line !== "")
    .join(" ");
}

/** What stops the component from being shared, read from its files without running them. */
export function componentProblems({ name, files }: SharedComponent): string[] {
  if (!Object.hasOwn(files, SHARED_ENTRY)) {
    return [`${name} needs a file ${SHARED_ENTRY}, which exports the component.`];
  }
  const declared = declaredOptions(files);
  return [
    ...(descriptionOf({ files }) === ""
      ? [
          `${SHARED_ENTRY} needs to open with a comment that says what the component draws and when to use it.`,
        ]
      : []),
    ...("problem" in declared ? [declared.problem] : []),
    ...fileProblems(name, files),
  ];
}

/** The checks on the client repo's components/ folders (validate-repo.ts). */
export async function validateComponents(repoDir: string): Promise<FileReport[]> {
  return (await publishedComponents(repoDir)).map((component) => ({
    file: componentFile(component.name, SHARED_ENTRY),
    problems: componentProblems(component),
  }));
}
