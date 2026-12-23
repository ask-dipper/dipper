// Writes custom code to a folder of its own, where the compiler and the type checker read it.
import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, resolve, sep } from "node:path";
import { CommandError } from "@dipper/core";

/** Files the tools read as their own settings, which can name code to run on this server. */
const SETTINGS = /^(?:package|[jt]sconfig(?:\..*)?)\.json$|^\.|\.config\./u;

/** Refuses a file outside the folder, among its packages, or that would set up the tools. */
function placeOf(folder: string, path: string): string {
  const target = resolve(folder, path);
  if (!target.startsWith(folder + sep) || path.split(/[\\/]/u).includes("node_modules")) {
    throw new CommandError("invalid_input", `${path} is outside the code's own folder.`);
  }
  if (SETTINGS.test(basename(target))) {
    throw new CommandError("invalid_input", `Custom code can't hold a file named ${path}.`);
  }
  return target;
}

export async function writeCode(
  folder: string,
  files: Readonly<Record<string, string>>,
): Promise<void> {
  const places = Object.entries(files).map(([path, text]) => ({
    target: placeOf(folder, path),
    text,
  }));
  for (const { target, text } of places) {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, text, "utf8");
  }
}
