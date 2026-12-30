import { CommandError } from "../../errors.ts";
import type { CustomFilePatch, EditCustomInput } from "./input.ts";

export type FileEdit = Pick<EditCustomInput, "files" | "patches">;
/** A custom app's files, or those of what `owner` names, such as "The component bubbles". */
type Target = "app" | { readonly owner: string };

function patched(
  text: string | undefined,
  { path, find, replace, all = false }: CustomFilePatch,
  target: Target,
): string {
  if (text === undefined) {
    throw new CommandError(
      "invalid_input",
      target === "app"
        ? `Cannot patch ${path}: file does not exist in this app.`
        : `${target.owner} has no file ${path}.`,
    );
  }
  const parts = text.split(find);
  const count = parts.length - 1;
  if (count === 0) {
    throw new CommandError(
      "invalid_input",
      target === "app"
        ? `Cannot patch ${path}: target text was not found. Read the latest file with app.custom.get.`
        : `${path} doesn't hold the text to replace.`,
    );
  }
  if (count > 1 && !all) {
    throw new CommandError(
      "invalid_input",
      target === "app"
        ? `Cannot patch ${path}: target text matched ${String(count)} times. Include more surrounding context or pass all: true.`
        : `${path} holds the text to replace ${String(count)} times. Give more of the text around it, or set all: true.`,
    );
  }
  return parts.join(replace);
}

/** Replace or delete whole files first, then apply each patch to the result of the last. */
export function editedFiles(
  files: Readonly<Record<string, string>>,
  edit: FileEdit,
  target: Target,
): Record<string, string> {
  const next = new Map(Object.entries(files));
  for (const [path, text] of Object.entries(edit.files ?? {})) {
    if (text === null) {
      next.delete(path);
    } else {
      next.set(path, text);
    }
  }
  for (const patch of edit.patches ?? []) {
    next.set(patch.path, patched(next.get(patch.path), patch, target));
  }
  return Object.fromEntries(next);
}
