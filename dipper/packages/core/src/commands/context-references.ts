// What still uses commands and files from before written context became documents, for
// context.upgrade.preview. It opens only the client's shared skills this person may use and the
// workspace routines they look after. Nothing else is read or counted, and it never says what the
// text around a match is.
import Type, { type Static } from "typebox";
import { parseAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { manages } from "../access/narrows.ts";
import { routineIdOf } from "../access/person.ts";
import type { Context } from "../command.ts";
import type { StoredRoutine } from "../routines/schema.ts";
import type { Skill } from "../skills/file.ts";
import { isFor, readSkills } from "../skills/repo.ts";

/** Each old way of doing something, how a text names it, and what to do about it. */
const OLD_WAYS = [
  {
    uses: "recall",
    // Also an everyday word, as in a product recall, so only where it reads as a command.
    named: /(?:command:|\b(?:call|run|use)\s+|["'`])recall(?![\w.-])/iu,
    now: "recall is gone. Search with context.search instead.",
  },
  {
    uses: "context.assemble",
    named: /(?<![\w.-])context\.assemble(?![\w-])/u,
    now: "Use context.search to find matches, then context.get to open each one.",
  },
  {
    uses: "brand.get",
    named: /(?<![\w.-])brand\.get(?![\w-])/u,
    now: "brand.get is gone. The company description is a note. Find it with context.search, then open it with context.get.",
  },
  {
    uses: "brand.history",
    named: /(?<![\w.-])brand\.history(?![\w-])/u,
    now: "brand.history is gone. The company description is a note, so read its versions with note.history.",
  },
  {
    uses: "brand.publish",
    named: /(?<![\w.-])brand\.publish(?![\w-])/u,
    now: "brand.publish is gone. The company description is a note that is always included. An admin changes it with note.revise, then note.publish.",
  },
  {
    uses: "memory.*",
    named: /(?<![\w.-])memory\.(?:list|learn|edit|undo|forget|receipt|block\.remove)(?![\w-])/u,
    now: "memory commands are gone. Dipper no longer keeps personal preferences.",
  },
  {
    uses: "discovery.*",
    named: /(?<![\w.-])discovery\.(?:consent\.get|consent\.set|suggestions|dismiss)(?![\w-])/u,
    now: "discovery commands are gone. Dipper no longer suggests anything about repeated work.",
  },
  {
    uses: "note.create",
    named: /(?<![\w.-])note\.create(?![\w-])/u,
    now: "note.create needs a title.",
  },
  {
    uses: "note.revise",
    named: /(?<![\w.-])note\.revise(?![\w-])/u,
    now: "note.revise needs a title.",
  },
  {
    uses: "term.*",
    named: /(?<![\w.-])term\.(?:publish|preview|list|remove)(?![\w-])/u,
    now: "Definitions are notes. Search context.search, then use note.create or note.revise and note.publish. A metric is authoritative for calculations.",
  },
  {
    uses: "terms.yml",
    named: /(?<![\w.-])terms\.yml(?![\w-])/u,
    now: "The database update imports definitions as ordinary notes. Use context.search and context.get to read them and note.revise and note.publish to change them.",
  },
  {
    uses: "activation: automatic",
    named: /\bactivation:\s*automatic\b/u,
    now: "An automatic skill needs type: instruction and a title.",
  },
] as const;

const MANUAL =
  "This covers only the client's shared skills you may use and the workspace routines you look after. Check scripts, apps, functions, unreadable files and pending requests by hand. Ask people to check their own skills and routines and any you can't open.";
const NO_ROUTINES = " Workspace routines couldn't be read, so check those by hand too.";

export const References = Type.Object(
  {
    found: Type.Array(
      Type.Object({
        kind: Type.Enum(["skill", "routine"]),
        id: Type.String({ description: "The skill's name, or the routine's ID." }),
        uses: Type.String({ description: "The old command, file, or setting it names." }),
        now: Type.String({ description: "What to do instead." }),
      }),
    ),
    manual: Type.String({ description: "What this didn't look at. Tell the person." }),
  },
  {
    description:
      "Shared skills and workspace routines that name something this version changed. Someone should review each: it may be fine already. context.upgrade doesn't change them, and they don't stop it.",
  },
);
export type References = Static<typeof References>;

type Found = References["found"][number];

const oldWaysIn = (kind: Found["kind"], id: string, texts: readonly string[]): Found[] =>
  OLD_WAYS.filter(({ named }) => texts.some((text) => named.test(text))).map(({ uses, now }) => ({
    ...{ kind, id, uses, now },
  }));

const skillTexts = ({ description, summary = "", instructions }: Skill): string[] => [
  description,
  summary,
  instructions,
];

const routineTexts = ({ prompt, skillInputs, task }: StoredRoutine): string[] => [
  prompt ?? "",
  ...Object.values(skillInputs),
  JSON.stringify(task ?? null),
];

/** A skill Dipper can't check has no known audience, so it is left out: its problems show elsewhere. */
async function inSkills({ repoDir, person }: Context): Promise<Found[]> {
  const { skills } = await readSkills(repoDir);
  return skills
    .flatMap(({ checked: { skill, legacy } }) => skill ?? legacy ?? [])
    .filter((skill) => skill.kind === "client" && isFor(skill, person))
    .flatMap((skill) => oldWaysIn("skill", skill.name, skillTexts(skill)));
}

/** Undefined where routines can't be read, which shouldn't hold up converting files. */
async function inRoutines({ repoDir, person, routines }: Context): Promise<Found[] | undefined> {
  if (routines === undefined) {
    return undefined;
  }
  const access = parseAccess(await readAccessFile(repoDir));
  // By ID, so no one's own routine is ever read.
  const ids = access.routines
    .filter((routine) => manages(person, routine))
    .map(({ email }) => routineIdOf(email));
  const read = await Promise.allSettled(ids.map(async (id) => routines.get(id)));
  if (read.some(({ status }) => status === "rejected")) {
    return undefined;
  }
  return read
    .flatMap((each) => (each.status === "fulfilled" ? (each.value ?? []) : []))
    .filter(({ workspace }) => Boolean(workspace))
    .flatMap((routine) => oldWaysIn("routine", routine.id, routineTexts(routine)));
}

export async function staleReferences(context: Context): Promise<References> {
  const [skills, routines] = await Promise.all([inSkills(context), inRoutines(context)]);
  return {
    found: [...skills, ...(routines ?? [])],
    manual: routines === undefined ? MANUAL + NO_ROUTINES : MANUAL,
  };
}
