// The workspace's slide themes and layouts (concept/slides.md#layouts-presets-and-brand-styling),
// kept in slides-brand.yaml at the client repo's root. Admins change it, each change in a commit.
import { isDeepStrictEqual } from "node:util";
import { stringify } from "yaml";
import {
  EMPTY_SLIDE_LIBRARY,
  libraryProblems,
  type SlideFontFile,
  validateWorkspaceTheme,
  withFontFile,
  WorkspaceSlideLibrary,
} from "@dipper/contracts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { changeRepoFile } from "../model/change-repo.ts";
import { checkYaml } from "../parse.ts";
import { repoText } from "../repo/files.ts";
import { addBrandFile } from "./slides-brand-files.ts";

const BRAND_FILE = "slides-brand.yaml";

/** The library the text holds. Throws when it has problems, so no save writes over the file. */
function parsed(text: string | undefined): WorkspaceSlideLibrary {
  if (text === undefined) {
    return EMPTY_SLIDE_LIBRARY;
  }
  const checked = checkYaml(WorkspaceSlideLibrary, text, EMPTY_SLIDE_LIBRARY);
  if ("problems" in checked) {
    throw new CommandError(
      "invalid_file",
      `${BRAND_FILE} has problems. Fix them first. ${checked.problems.join(" ")}`,
    );
  }
  return checked.value;
}

export const readBrandLibrary = async (repoDir: string): Promise<WorkspaceSlideLibrary> =>
  parsed(await repoText(repoDir, BRAND_FILE));

function checkLibrary(library: WorkspaceSlideLibrary): void {
  const { themes, layouts } = library;
  for (const { name, theme } of themes) {
    const problems = validateWorkspaceTheme(theme);
    if (problems.length > 0) {
      throw new CommandError("invalid_input", `Theme "${name}": ${problems.join(" ")}`);
    }
  }
  const empty = layouts.find(({ elements }) => elements.length === 0);
  if (empty !== undefined) {
    throw new CommandError("invalid_input", `Layout "${empty.label}" has no elements.`);
  }
  const problems = libraryProblems(library);
  if (problems.length > 0) {
    throw new CommandError("invalid_input", problems.join(" "));
  }
}

/** Saves the library `change` makes of the one there now, and commits it as the person. */
export async function changeBrandLibrary(
  context: Context,
  change: (now: WorkspaceSlideLibrary) => WorkspaceSlideLibrary,
): Promise<WorkspaceSlideLibrary> {
  return changeRepoFile(context, BRAND_FILE, (before) => {
    const now = parsed(before);
    const library = change(now);
    checkLibrary(library);
    return {
      text: isDeepStrictEqual(library, now) ? before : stringify(library),
      message: "Change the slide themes and layouts",
      result: library,
    };
  });
}

/** Adds a font file to the company's fonts, in the family its name says. */
export async function addBrandFont(
  context: Context,
  file: Omit<SlideFontFile, "id">,
): Promise<WorkspaceSlideLibrary> {
  // A library that can't be read takes no font, so its file isn't kept either.
  await readBrandLibrary(context.repoDir);
  const kept = await addBrandFile(context, file);
  return changeBrandLibrary(context, (now) => ({
    ...now,
    fonts: withFontFile(now.fonts ?? [], kept),
  }));
}
