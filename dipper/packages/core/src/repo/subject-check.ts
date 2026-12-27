// What is wrong with the permanent IDs a client repo holds (concept/access.md#stable-references).
// A damaged or shared ID closes the links to its subject, which otherwise only reads as missing.
import { CommandError } from "../errors.ts";
import { listed } from "../listed.ts";
import { hasConflictMarkers } from "../parse.ts";
import type { FileReport } from "./files.ts";
import { namespace, subjectIdOf, type SubjectKind } from "./subject.ts";

/** An ID as its owner's file holds it, whether or not it can be used. */
export interface StoredId {
  readonly kind: SubjectKind;
  readonly file: string;
  /** What holds it, in words that name nobody. The file is named beside it. */
  readonly holder: string;
  readonly value: unknown;
}

const REPAIR =
  "In Git, put the right ID back. If it's gone for good, take out what's there and have an admin run subject.initialize, which gives a new one that earlier links don't follow.";

const ANY_ID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gu;

/** The kind of damage, never the text itself. */
function damageIn(value: unknown): string {
  const text = typeof value === "string" ? value : "";
  if (hasConflictMarkers(text)) {
    return "still has Git conflict markers where its permanent ID goes";
  }
  if ((text.match(ANY_ID) ?? []).length > 1) {
    return "has more than one permanent ID";
  }
  return "has a permanent ID that can't be read";
}

function damaged(stored: readonly StoredId[]): StoredId[] {
  return stored.filter(({ value }) => subjectIdOf(value) === undefined);
}

/** A cube file nobody can read, in words that repeat none of it. */
const unreadableIn = ({ text }: { readonly text: string }): string =>
  hasConflictMarkers(text) ? "still has Git conflict markers" : "can't be read as a cube file";

interface Reader {
  /** Whether the person may already see this file. The rest are only counted. */
  readonly sees: (file: string) => boolean;
  /** Whether they may run workspace.validate, which says more about each file. */
  readonly validates: boolean;
}

/** Never choose between two IDs, or replace one that a repair could bring back. It names no
 * members, and no file the person can't see. */
export function refuseDamagedIds(
  stored: readonly StoredId[],
  unreadable: readonly { readonly file: string; readonly text: string }[],
  { sees, validates }: Reader,
): void {
  const ids = damaged(stored).map(({ file, value }) => ({ file, wrong: damageIn(value) }));
  const files = unreadable.map((each) => ({ file: each.file, wrong: unreadableIn(each) }));
  const found = [...ids, ...files];
  if (found.length === 0) {
    return;
  }
  const seen = found.filter(({ file }) => sees(file));
  const hidden = new Set(found.map(({ file }) => file).filter((file) => !sees(file))).size;
  const said = [
    "No IDs were assigned.",
    ...new Set(seen.map(({ file, wrong }) => `${file} ${wrong}.`)),
    ...(ids.some(({ file }) => sees(file)) ? [REPAIR] : []),
    ...(files.some(({ file }) => sees(file)) ? ["Repair the cube file in Git first."] : []),
    ...(hidden === 0
      ? []
      : [
          `${String(hidden)} ${seen.length === 0 ? "" : "more "}${hidden === 1 ? "file you can't see here needs" : "files you can't see here need"} repair. Ask a developer to run workspace.validate, which names ${hidden === 1 ? "it" : "them"}.`,
        ]),
    ...(validates ? ["workspace.validate says more about each file."] : []),
  ];
  throw new CommandError("invalid_file", said.join(" "));
}

/** Said first, since it is worse than anything else a warning says. */
const STOPS_CUBE =
  "Until this file is fixed, Cube can't answer any query, not only the ones that read its cubes.";

const MEANWHILE =
  "Its members keep their permanent IDs, but links to them, such as notes, don't open. Not checked: its cubes, every cube's dates, and any managed view that reads a cube Dipper can't find";

/** What is left out when Cube has refused the model. */
const ASKS_CUBE = ", and what apps, hubs, terms, events and Home read from Cube";

/** What is wrong with the file and where, without the lines of it that a parser's message quotes. */
function whyUnreadable(text: string, problems: readonly string[]): string {
  if (hasConflictMarkers(text)) {
    const line = text.split("\n").findIndex(hasConflictMarkers) + 1;
    return `It still has Git conflict markers, from line ${String(line)}. Resolve them in Git.`;
  }
  const said = problems.map((problem) => problem.replace(/:?\n[\s\S]*$/u, ""));
  return `Dipper can't read it: ${said.join("; ").replace(/\.$/u, "")}.`;
}

/**
 * The cube files Dipper can't read. Each only warns, a broken one too: a failure would hold up every
 * other commit in a repo whose hook runs `dipper validate`. `cubeStopped` is whether Cube refused
 * the model beside a broken file, which leaves the checks that ask it undone.
 */
export function cubeFileReports(
  unreadable: readonly {
    readonly file: string;
    readonly text: string;
    readonly problems: readonly string[];
    readonly broken: boolean;
  }[],
  cubeStopped: boolean,
): FileReport[] {
  return unreadable.map(({ file, text, problems, broken }) => {
    const why = whyUnreadable(text, problems);
    return broken
      ? {
          file,
          problems: [],
          warnings: [`${STOPS_CUBE} ${why} ${MEANWHILE}${cubeStopped ? ASKS_CUBE : ""}.`],
          stopsCube: true,
        }
      : {
          file,
          problems: [],
          warnings: [`${why} Links to its members, such as notes, don't open.`],
        };
  });
}

function sharedWith(holders: readonly StoredId[], one: StoredId): string {
  return listed(
    holders
      .filter((other) => other !== one)
      .map(({ file, holder }) => (file === one.file ? holder : `${holder} in ${file}`)),
  );
}

/** Warnings, since every other subject still works. A file with none isn't listed. */
export function identityReports(stored: readonly StoredId[]): FileReport[] {
  const warnings = new Map<string, string[]>();
  const warn = (file: string, warning: string) => {
    warnings.set(file, [...(warnings.get(file) ?? []), warning]);
  };
  for (const { file, holder, value } of damaged(stored)) {
    warn(file, `${holder} ${damageIn(value)}, so links to it don't open. ${REPAIR}`);
  }
  const holding = new Map<string, StoredId[]>();
  for (const one of stored) {
    const id = subjectIdOf(one.value);
    if (id !== undefined) {
      const key = `${namespace(one.kind)} ${id}`;
      holding.set(key, [...(holding.get(key) ?? []), one]);
    }
  }
  for (const holders of holding.values()) {
    for (const one of holders.length > 1 ? holders : []) {
      warn(
        one.file,
        `${one.holder} has the same permanent ID as ${sharedWith(holders, one)}, so links to them don't open. In Git, take the ID out of the copy, then have an admin run subject.initialize to give it its own.`,
      );
    }
  }
  return [...warnings].map(([file, each]) => ({ file, problems: [], warnings: each }));
}
