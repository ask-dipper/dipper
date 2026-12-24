// The changelog entries waiting for a release: one file per change in changes/, so two pull requests
// never edit the same lines (docs/release-policy.md). A release gathers them into CHANGELOG.md.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/** The folder of entry files, relative to dipper/. */
export const CHANGES = "changes";
/** Says how to write an entry, and keeps the folder in Git after a release empties it. */
const GUIDE = `${CHANGES}/README.md`;

/** One change's file: its path relative to dipper/, and its text. */
export interface EntryFile {
  readonly path: string;
  readonly text: string;
}

/** Whether a path, relative to dipper/, is in the folder of entries and isn't its guide or hidden. */
export function isEntryPath(path: string): boolean {
  return path.startsWith(`${CHANGES}/`) && !path.startsWith(`${CHANGES}/.`) && path !== GUIDE;
}

/** The entry files of a checkout, by name. A folder there has no text, and `entryProblems` refuses it. */
export function entryFiles(root: string): EntryFile[] {
  return readdirSync(resolve(root, CHANGES), { withFileTypes: true })
    .map((item) => ({ path: `${CHANGES}/${item.name}`, folder: item.isDirectory() }))
    .filter(({ path }) => isEntryPath(path))
    .toSorted((a, b) => (a.path < b.path ? -1 : 1))
    .map(({ path, folder }) => ({
      path,
      text: folder ? "" : readFileSync(resolve(root, path), "utf8"),
    }));
}

/** The bullets of a changelog section, without their "- ", each with its wrapped lines. */
export function entries(section: string): string[] {
  return section
    .split(/^- /mu)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
}

/** Whether an entry says it is breaking, which decides the next version. */
export const breaking = (entry: string): boolean => entry.startsWith("Breaking:");

/** Why a file in changes/ can't go in the changelog as it is. */
export function entryProblems({ path, text }: EntryFile): string[] {
  if (!/^changes\/[a-z0-9][a-z0-9-]*\.md$/u.test(path)) {
    return [
      `${path} isn't an entry. Name it after the change, such as ${CHANGES}/faster-charts.md.`,
    ];
  }
  // Any other line would join the entry above it, and a breaking one there wouldn't count.
  if (!text.startsWith("- ") || /^(?!- )\S/mu.test(text)) {
    return [
      `${path} holds only bullets, each starting with "- ", with any wrapped lines indented. ` +
        "It has no headings or other text.",
    ];
  }
  return entries(text)
    .filter((entry) => !/Upgrade step:\s*\S/u.test(entry))
    .map(
      (entry) =>
        `${path} has an entry with no upgrade step: "${entry.slice(0, 60)}". End it with ` +
        '"Upgrade step:" and the step, or "Upgrade step: none."',
    );
}

/**
 * What the changelog says of these files: their entries, breaking ones first. A link is written from
 * changes/, where people read and check it, and moves up a folder with its entry.
 */
export function pendingSection(files: readonly EntryFile[]): string {
  const all = files.flatMap(({ text }) => entries(text));
  return [...all.filter(breaking), ...all.filter((entry) => !breaking(entry))]
    .map((entry) => `- ${entry.replaceAll("](../", "](")}`)
    .join("\n");
}
