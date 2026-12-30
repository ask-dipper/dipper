// The code of custom components: an app's own (concept/custom-components.md#editing-and-publishing):
// files in apps/<id>/components/, which a draft changes with component.code ops and a publish
// commits with app.yaml, and with it the code of the shared components the app uses (shared.ts). The
// functions and tables those components use are in the app's folder too, changed with app.code ops.
import {
  AppCodePath,
  CardFilePath,
  CodePath,
  custom,
  MAX_CUSTOM_FILE_BYTES,
  MAX_CUSTOM_FILES,
  MAX_CUSTOM_TOTAL_BYTES,
  type App,
  type AppOp,
  type CustomComponent,
} from "@dipper/contracts";
import { Value } from "typebox/value";
import { CommandError } from "../../errors.ts";
import { editedFiles, type FileEdit } from "../custom/edit-files.ts";
import type { DraftEntry } from "../drafts/schema.ts";
import { capabilitiesOf } from "../capabilities.ts";
import { placedComponents } from "../tree.ts";

/**
 * Each file's text by its path in the app's folder, such as components/bubbles/index.tsx. A shared
 * component's is under its name, such as workspace.bubbles/index.tsx.
 */
export type CodeFiles = Readonly<Record<string, string>>;

/** Whether the path is a function's or a table's in the app's folder, which its cards share. */
const isAppCode = (path: string): boolean => Value.Check(AppCodePath, path);

/** Whether the path in the app's folder is one of its components' code. */
export const isCode = (path: string): boolean => Value.Check(CardFilePath, path);

type CodeOp = Extract<AppOp, { op: "component.code" }>;
type AppCodeOp = Extract<AppOp, { op: "app.code" }>;

/** The component's folder in a path such as components/bubbles/index.tsx: bubbles. */
export const folderIn = (path: string): string => path.split("/")[1] ?? "";

/** The files under a folder, by their paths within it. */
function within(files: CodeFiles, folder: string): Record<string, string> {
  const prefix = `${folder}/`;
  return Object.fromEntries(
    Object.entries(files).flatMap(([path, text]) =>
      path.startsWith(prefix) ? [[path.slice(prefix.length), text]] : [],
    ),
  );
}

/** The files of an app's own component, by their paths within its folder. */
export const filesIn = (files: CodeFiles, folder: string): Record<string, string> =>
  within(files, `components/${folder}`);

const isPath = (path: string): boolean => Value.Check(CodePath, path);

/** File names become paths on disk, so only the ones a component can have get through. */
function requirePaths(name: string, { files = {} }: FileEdit): void {
  const bad = Object.keys(files).find((path) => !isPath(path));
  if (bad !== undefined) {
    throw new CommandError(
      "invalid_input",
      `The component ${name} can't have a file named ${JSON.stringify(bad)}. Use letters, digits, - and _, and end the name in .tsx, .ts, .jsx, .js, .css, or .json, such as parts/row.tsx.`,
    );
  }
}

function limitProblem(owner: string, files: CodeFiles): string | undefined {
  const own = Object.entries(files);
  if (own.length > MAX_CUSTOM_FILES) {
    return `${owner} can have at most ${String(MAX_CUSTOM_FILES)} files.`;
  }
  const sizes = own.map(([path, text]) => ({ path, bytes: Buffer.byteLength(text) }));
  const large = sizes.find(({ bytes }) => bytes > MAX_CUSTOM_FILE_BYTES);
  if (large !== undefined) {
    return `${large.path} is over the limit of ${String(MAX_CUSTOM_FILE_BYTES)} bytes for one file.`;
  }
  return sizes.reduce((total, { bytes }) => total + bytes, 0) > MAX_CUSTOM_TOTAL_BYTES
    ? `${owner} is over the limit of ${String(MAX_CUSTOM_TOTAL_BYTES)} bytes in all.`
    : undefined;
}

/**
 * One component's files, by their paths in its folder, with an edit made. Throws when it doesn't
 * apply.
 */
export function editedCode(name: string, files: CodeFiles, edit: FileEdit): CodeFiles {
  requirePaths(name, edit);
  return editedWithin(`The component ${name}`, files, edit);
}

function editedWithin(owner: string, files: CodeFiles, edit: FileEdit): CodeFiles {
  const result = editedFiles(files, edit, { owner });
  const problem = limitProblem(owner, result);
  if (problem !== undefined) {
    throw new CommandError("invalid_input", problem);
  }
  return result;
}

/** The functions and tables among the files, by their paths in the app's folder. */
export const appCodeIn = (files: CodeFiles): CodeFiles =>
  Object.fromEntries(Object.entries(files).filter(([path]) => isAppCode(path)));

/** The app's files with its functions or tables edited. */
function editedAppCode(files: CodeFiles, op: AppCodeOp): CodeFiles {
  mustEditFiles(op);
  const others = Object.entries(files).filter(([path]) => !isAppCode(path));
  return {
    ...Object.fromEntries(others),
    ...editedWithin("The app's folder", appCodeIn(files), op),
  };
}

function mustEditFiles({ op, files, patches }: CodeOp | AppCodeOp): void {
  if (files === undefined && patches === undefined) {
    throw new CommandError("invalid_input", `${op} needs files, patches, or both.`);
  }
}

/** The app's files with one of its components edited. */
function edited(files: CodeFiles, op: CodeOp): CodeFiles {
  mustEditFiles(op);
  const prefix = `components/${op.name}/`;
  const others = Object.entries(files).filter(([path]) => !path.startsWith(prefix));
  const own = Object.entries(editedCode(op.name, filesIn(files, op.name), op));
  return Object.fromEntries([
    ...others,
    ...own.map(([path, text]): [string, string] => [`${prefix}${path}`, text]),
  ]);
}

/** The files with one of a draft's changes made. Most changes leave them as they are. */
export function withCode(files: CodeFiles, entry: DraftEntry): CodeFiles {
  if (entry.kind === "restore") {
    return Object.fromEntries(Object.entries(entry.files ?? {}).filter(([path]) => isCode(path)));
  }
  if (entry.op.op === "app.code") {
    return editedAppCode(files, entry.op);
  }
  return entry.op.op === "component.code" ? edited(files, entry.op) : files;
}

/** The files with each change made in turn. Throws at the first that doesn't apply. */
export const replayCode = (files: CodeFiles, entries: readonly DraftEntry[]): CodeFiles =>
  entries.reduce(withCode, files);

export interface CustomCard {
  readonly card: CustomComponent;
  /** The shared component that draws it, such as workspace.channel_bubbles. */
  readonly shared?: string;
  /** The folder of the app's own code that draws it, such as channel-bubbles. */
  readonly folder?: string;
  readonly entry: string;
}

function cardOf(card: CustomComponent): CustomCard {
  const shared = custom.sharedOf(card);
  const folder = custom.folderOf(card);
  return {
    card,
    entry: custom.entryOf(card),
    ...(shared === undefined ? {} : { shared }),
    ...(folder === undefined ? {} : { folder }),
  };
}

/** The app's custom components, each with where its code is. */
export const customCards = (app: App): CustomCard[] =>
  placedComponents(app).flatMap(({ component }) =>
    custom.is(component) ? [cardOf(component)] : [],
  );

/** The folders of the app's own code that its cards use, each once. */
export const ownFolders = (app: App): string[] => [
  ...new Set(customCards(app).flatMap(({ folder }) => folder ?? [])),
];

/** The code that draws the card, by its paths in the component's folder. */
export const codeOf = (files: CodeFiles, { shared, folder }: CustomCard): Record<string, string> =>
  shared === undefined ? filesIn(files, folder ?? "") : within(files, shared);

/**
 * The app's own files that a card uses. A publish leaves the others out, except a table's, whose
 * records outlast the last card that shows them.
 */
export function usedCode(app: App, files: CodeFiles): CodeFiles {
  const folders = ownFolders(app).map((folder) => `components/${folder}/`);
  const functions = new Set(
    (capabilitiesOf(app).functions ?? []).map((name) => `functions/${name}.py`),
  );
  return Object.fromEntries(
    Object.entries(files).filter(
      ([path]) =>
        path.startsWith("tables/") ||
        functions.has(path) ||
        folders.some((folder) => path.startsWith(folder)),
    ),
  );
}

export const sameCode = (a: CodeFiles, b: CodeFiles): boolean =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([path, text]) => b[path] === text);
