// The components everyone here shares (concept/custom-components.md#sharing-one): files in the client
// repo's components/<name>/ folder. An app's card names one, and always draws the newest published.
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { CodePath, SHARED_ENTRY, SharedComponentName, type App } from "@dipper/contracts";
import { Value } from "typebox/value";
import type { Context } from "../../command.ts";
import { seesDraft } from "../../drafts/authored.ts";
import { CommandError, ifMissing } from "../../errors.ts";
import type { FileReport } from "../../repo/files.ts";
import { filesUnder } from "../custom/files.ts";
import { codeOf, customCards, filesIn, type CodeFiles } from "./code.ts";
import { cardProblems, declaredOptions, fileProblems } from "./review.ts";
import type { SharedComponent } from "./schema.ts";
import { componentDrafts } from "./stored.ts";

const WORKSPACE = "workspace.";
const FOLDER = "components";

/** The component's file in the client repo. */
export const componentFile = (name: string, path: string): string =>
  `${FOLDER}/${name.slice(WORKSPACE.length)}/${path}`;

/** Only descend into actual component folders, even when looking up a single name. */
export async function publishedComponents(
  repoDir: string,
  only?: ReadonlySet<string>,
): Promise<SharedComponent[]> {
  const entries = await readdir(join(repoDir, FOLDER), { withFileTypes: true }).catch(
    ifMissing([]),
  );
  const found: SharedComponent[] = [];
  for (const entry of entries) {
    const name = WORKSPACE + entry.name;
    if (
      !entry.isDirectory() ||
      (only && !only.has(name)) ||
      !Value.Check(SharedComponentName, name)
    ) {
      continue;
    }
    const folder = `${FOLDER}/${entry.name}`;
    const code = await filesUnder(repoDir, [folder], (path) =>
      Value.Check(CodePath, path.slice(folder.length + 1)),
    );
    if (Object.keys(code).length > 0) {
      found.push({ name, files: filesIn(code, entry.name) });
    }
  }
  return found.toSorted((a, b) => (a.name < b.name ? -1 : 1));
}

export const publishedComponent = async (
  repoDir: string,
  name: string,
): Promise<SharedComponent | undefined> => (await publishedComponents(repoDir, new Set([name])))[0];

/** The published component, or not_found. */
export async function findComponent(context: Context, name: string): Promise<SharedComponent> {
  const found = await publishedComponent(context.repoDir, name);
  if (found === undefined) {
    throw new CommandError(
      "not_found",
      `There is no published component named ${name}. See them with app.component.list.`,
    );
  }
  return found;
}

/** Only the components the app draws. A draft the person may see replaces its published files. */
async function sharedCode(repoDir: string, app: App, editor?: Context): Promise<CodeFiles> {
  const names = new Set(customCards(app).flatMap(({ shared }) => shared ?? []));
  if (names.size === 0) {
    return {};
  }
  const drafts =
    editor === undefined
      ? []
      : (await componentDrafts.every(editor, names)).filter(
          (draft) =>
            draft.name === draft.definition.name &&
            names.has(draft.name) &&
            seesDraft(editor, draft),
        );
  const remaining = new Set(names);
  for (const { name } of drafts) {
    remaining.delete(name);
  }
  const published = remaining.size === 0 ? [] : await publishedComponents(repoDir, remaining);
  const components = [...published, ...drafts.map(({ definition }) => definition)];
  return Object.fromEntries(
    components.flatMap(({ name, files }) =>
      Object.entries(files).map(([path, text]) => [`${name}/${path}`, text]),
    ),
  );
}

export const visibleCode = async (context: Context, app: App): Promise<CodeFiles> =>
  sharedCode(context.repoDir, app, context);

export const publishedCode = async (repoDir: string, app: App): Promise<CodeFiles> =>
  sharedCode(repoDir, app);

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
