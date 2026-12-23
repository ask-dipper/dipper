// The code of an app's custom components (concept/custom-components.md#editing-and-publishing):
// files in apps/<id>/components/, which a draft changes with component.code ops and a publish
// commits with app.yaml.
import {
  ComponentFilePath,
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
import type { DraftEntry } from "../drafts/schema.ts";
import { placedComponents } from "../tree.ts";

/** Each file's text by its path in the app's folder, such as components/bubbles/index.tsx. */
export type CodeFiles = Readonly<Record<string, string>>;

/** Whether the path in the app's folder is one a component's file can have. */
export const isCode = (path: string): boolean => Value.Check(ComponentFilePath, path);

type CodeOp = Extract<AppOp, { op: "component.code" }>;
type Patch = NonNullable<CodeOp["patches"]>[number];

/** The component's own files, by their paths within its folder. */
export function filesIn(files: CodeFiles, folder: string): Record<string, string> {
  const prefix = `components/${folder}/`;
  return Object.fromEntries(
    Object.entries(files).flatMap(([path, text]) =>
      path.startsWith(prefix) ? [[path.slice(prefix.length), text]] : [],
    ),
  );
}

/** File names become paths on disk, so only the ones a component can have get through. */
function requirePaths(op: CodeOp): void {
  const bad = Object.keys(op.files ?? {}).find((path) => !isCode(`components/${op.name}/${path}`));
  if (bad !== undefined) {
    throw new CommandError(
      "invalid_input",
      `The component ${op.name} can't have a file named ${JSON.stringify(bad)}. Use letters, digits, - and _, and end the name in .tsx, .ts, .jsx, .js, .css, or .json, such as parts/row.tsx.`,
    );
  }
}

function patched(text: string, { path, find, replace, all = false }: Patch): string {
  const parts = text.split(find);
  if (parts.length === 1) {
    throw new CommandError("invalid_input", `${path} doesn't hold the text to replace.`);
  }
  if (parts.length > 2 && !all) {
    throw new CommandError(
      "invalid_input",
      `${path} holds the text to replace ${String(parts.length - 1)} times. Give more of the text around it, or set all: true.`,
    );
  }
  return parts.join(replace);
}

function limitProblem(files: CodeFiles, folder: string): string | undefined {
  const own = Object.entries(filesIn(files, folder));
  if (own.length > MAX_CUSTOM_FILES) {
    return `The component ${folder} can have at most ${String(MAX_CUSTOM_FILES)} files.`;
  }
  const sizes = own.map(([path, text]) => ({ path, bytes: Buffer.byteLength(text) }));
  const large = sizes.find(({ bytes }) => bytes > MAX_CUSTOM_FILE_BYTES);
  if (large !== undefined) {
    return `${large.path} is over the limit of ${String(MAX_CUSTOM_FILE_BYTES)} bytes for one file.`;
  }
  return sizes.reduce((total, { bytes }) => total + bytes, 0) > MAX_CUSTOM_TOTAL_BYTES
    ? `The component ${folder} is over the limit of ${String(MAX_CUSTOM_TOTAL_BYTES)} bytes in all.`
    : undefined;
}

/** The files with one edit made. Throws when it doesn't apply. */
function edited(files: CodeFiles, op: CodeOp): CodeFiles {
  if (op.files === undefined && op.patches === undefined) {
    throw new CommandError("invalid_input", "component.code needs files, patches, or both.");
  }
  requirePaths(op);
  const next = new Map(Object.entries(files));
  const pathOf = (path: string): string => `components/${op.name}/${path}`;
  for (const [path, text] of Object.entries(op.files ?? {})) {
    if (text === null) {
      next.delete(pathOf(path));
    } else {
      next.set(pathOf(path), text);
    }
  }
  for (const patch of op.patches ?? []) {
    const text = next.get(pathOf(patch.path));
    if (text === undefined) {
      throw new CommandError(
        "invalid_input",
        `The component ${op.name} has no file ${patch.path}.`,
      );
    }
    next.set(pathOf(patch.path), patched(text, patch));
  }
  const result = Object.fromEntries(next);
  const problem = limitProblem(result, op.name);
  if (problem !== undefined) {
    throw new CommandError("invalid_input", problem);
  }
  return result;
}

/** The files with one of a draft's changes made. Most changes leave them as they are. */
export function withCode(files: CodeFiles, entry: DraftEntry): CodeFiles {
  if (entry.kind === "restore") {
    return Object.fromEntries(Object.entries(entry.files ?? {}).filter(([path]) => isCode(path)));
  }
  return entry.op.op === "component.code" ? edited(files, entry.op) : files;
}

/** The files with each change made in turn. Throws at the first that doesn't apply. */
export const replayCode = (files: CodeFiles, entries: readonly DraftEntry[]): CodeFiles =>
  entries.reduce(withCode, files);

export interface CustomCard {
  readonly card: CustomComponent;
  readonly folder: string;
  readonly entry: string;
}

/** The app's custom components, with the folder and entry file of each one's code. */
export const customCards = (app: App): CustomCard[] =>
  placedComponents(app).flatMap(({ component }) =>
    custom.is(component)
      ? [
          {
            card: component,
            folder: custom.folderOf(component),
            entry: custom.entryOf(component),
          },
        ]
      : [],
  );

/** The files that a card uses. A publish leaves the others out. */
export function usedCode(app: App, files: CodeFiles): CodeFiles {
  const folders = new Set(customCards(app).map(({ folder }) => folder));
  return Object.fromEntries(
    Object.entries(files).filter(([path]) => folders.has(path.split("/")[1] ?? "")),
  );
}

export const sameCode = (a: CodeFiles, b: CodeFiles): boolean =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([path, text]) => b[path] === text);
