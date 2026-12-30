// What renaming and removing a group or a scope share (concept/access.md#renaming-and-removing-a-group,
// concept/access.md#renaming-and-removing-a-scope): access.yaml and every other file that names
// the name change together, in one commit as the person.
import { builtInKind, parseAccess } from "../access/access.ts";
import { checkNameFree } from "../access/rules.ts";
import type { TString } from "typebox";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { groupFiles, type GroupFile } from "../access/group-files.ts";
import { namesGroup, removeGroupIn, renameGroupIn } from "../access/group-names.ts";
import { withoutUsers } from "../mcp/clear-users.ts";
import { changeRepoFile } from "../model/change-repo.ts";
import { checkDocumentNames } from "./document-names.ts";
import { finishMove, readyMove } from "./access-names.ts";
import { moveOp, type AccessOp, type Move } from "./access-change.ts";

/** The name after the move, and each file it rewrote, access.yaml first. */
interface Moved {
  readonly name: string;
  readonly files: string[];
  /** What is left to do, when the name couldn't be taken out of everything outside the repo. */
  readonly left?: string | undefined;
}

/**
 * Throws unless access.yaml declares the group or the scope, and it isn't one Dipper keeps. A
 * rename also needs a name no group or scope has yet: Cube reads both as one list.
 */
function checkMovable(text: string, { kind, name, to }: Move): void {
  const builtIn = builtInKind(name);
  // Group operations also refuse built-in scopes that older files listed as groups.
  if (builtIn === kind || builtIn === "scope") {
    throw new CommandError(
      "invalid_input",
      `${name} is a built-in ${builtIn}. It can't be renamed or removed.`,
    );
  }
  const access = parseAccess(text);
  const declared = kind === "group" ? access.groups : access.scopes;
  if (!declared.some((each) => each.name === name)) {
    throw new CommandError("not_found", `access.yaml has no ${kind} ${name}.`);
  }
  if (to !== undefined) {
    checkNameFree(access, to);
  }
}

/** The file's text after the move, or undefined when the move leaves it as it is. */
function moved(file: GroupFile, { name, to, refuse }: Move): string | undefined {
  refuse?.(name, file);
  if (to !== undefined) {
    // An earlier group may have had the new name, and left it here when it was removed in Git.
    const text =
      file.kind === "mcp" ? withoutUsers(file.text, { groups: new Set([to]) }) : file.text;
    return renameGroupIn(file.kind, text, name, to);
  }
  const removed = removeGroupIn(file.kind, file.text, name, file.file);
  if ("refused" in removed) {
    throw new CommandError("conflict", removed.refused);
  }
  return removed.text;
}

function parsed(access: string): void {
  try {
    parseAccess(access);
  } catch (error) {
    if (error instanceof Error) {
      throw new CommandError("invalid_input", error.message);
    }
    throw error;
  }
}

/**
 * Renames or removes the name in every file that names it, and commits them as one change, then
 * does the same to what names it outside the client repo (access-names.ts).
 */
export async function moveName(context: Context, move: Move): Promise<Moved> {
  const { kind, name, to } = move;
  let left: string | undefined;
  const made = await changeRepoFile(
    context,
    "access.yaml",
    async (before) => {
      if (before === undefined) {
        throw new CommandError("invalid_file", "The client repo has no access.yaml.");
      }
      checkMovable(before, move);
      const files = (await groupFiles(context.repoDir)).filter(
        ({ file, kind: fileKind, text }) =>
          file !== "access.yaml" && (fileKind === "mcp" || namesGroup(fileKind, text, name)),
      );
      const accessKind = kind === "scope" ? "scopes" : "access";
      const access = moved({ file: "access.yaml", kind: accessKind, text: before }, move) ?? before;
      const also = files.flatMap((each) => {
        const text = moved(each, move);
        return text === undefined || text === each.text ? [] : [{ file: each.file, text }];
      });
      parsed(access);
      await checkDocumentNames(context, new Set(to === undefined ? [] : [to]), name);
      await readyMove(context, move);
      return {
        text: access,
        message: to === undefined ? `Remove ${kind} ${name}` : `Rename ${kind} ${name} to ${to}`,
        also,
        result: { name: to ?? name, files: ["access.yaml", ...also.map(({ file }) => file)] },
      };
    },
    async () => {
      left = await finishMove(context, move);
    },
  );
  return { ...made, left };
}

/** What sets a group's rename and remove ops apart from a scope's. */
interface Moving {
  readonly kind: "group" | "scope";
  /** The schema of the name, in the input under the kind, such as group. */
  readonly Name: TString;
  /** What the rename and the remove do. */
  readonly renames: string;
  readonly removes: string;
  /** Throws to refuse removing the name, for one file that names it. */
  readonly refuseRemoving?: (name: string, file: GroupFile) => void;
}

/** The name under this key of an op's input, which its schema has already checked. */
function nameIn(input: Readonly<Record<string, string>>, key: string): string {
  const name = input[key];
  if (name === undefined) {
    throw new CommandError("invalid_input", `Name the ${key}.`);
  }
  return name;
}

/** <kind>.rename and <kind>.remove, each its own commit as the person. */
export function moveOps({ kind, Name, renames, removes, refuseRemoving }: Moving): AccessOp[] {
  return [
    moveOp({
      name: `${kind}.rename`,
      about: renames,
      fields: { [kind]: Name, to: Name },
      move: (input) => ({ kind, name: nameIn(input, kind), to: nameIn(input, "to") }),
    }),
    moveOp({
      name: `${kind}.remove`,
      about: removes,
      fields: { [kind]: Name },
      move: (input) => ({ kind, name: nameIn(input, kind), refuse: refuseRemoving }),
    }),
  ];
}
