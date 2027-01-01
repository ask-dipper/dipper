// What still uses commands and files that Dipper no longer has, for
// skill.upgrade.preview. It opens only the client's shared skills this person may use.
// Nothing else is read or counted, and it never says what the
// text around a match is.
import Type, { type Static } from "typebox";
import type { Context } from "../command.ts";
import type { Skill } from "../skills/file.ts";
import { isFor, readSkills } from "../skills/repo.ts";

const GONE =
  "Dipper no longer keeps notes, events or business definitions. Put how to do something in a skill, and what a number means in its metric.";

/** Each old way of doing something, how a text names it, and what to do about it. */
const OLD_WAYS = [
  {
    uses: "recall",
    // Also an everyday word, as in a product recall, so only where it reads as a command.
    named: /(?:command:|\b(?:call|run|use)\s+|["'`])recall(?![\w.-])/iu,
    now: GONE,
  },
  {
    uses: "context.*",
    named: /(?<![\w.-])context[._](?:assemble|always|search|get|history|changes)(?![\w-])/u,
    now: GONE,
  },
  {
    uses: "context.upgrade",
    named: /(?<![\w.-])context\.upgrade(?![\w-])/u,
    now: "It is now skill.upgrade, with skill.upgrade.preview.",
  },
  {
    uses: "brand.*",
    named: /(?<![\w.-])brand\.(?:get|history|publish)(?![\w-])/u,
    now: GONE,
  },
  {
    uses: "note.*",
    named:
      /(?<![\w.-])note\.(?:create|revise|publish|supersede|withdraw|erase|get|list|history)(?![\w-])/u,
    now: GONE,
  },
  {
    uses: "event.*",
    named: /(?<![\w.-])event\.(?:list|preview|publish|remove)(?![\w-])/u,
    now: GONE,
  },
  {
    uses: "term.*",
    named: /(?<![\w.-])term\.(?:publish|preview|list|remove)(?![\w-])/u,
    now: GONE,
  },
  {
    uses: "terms.yml",
    named: /(?<![\w.-])terms\.yml(?![\w-])/u,
    now: GONE,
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
    uses: "activation: automatic",
    named: /\bactivation:\s*automatic\b/u,
    now: "An automatic skill needs type: instruction and a title.",
  },
] as const;

const MANUAL =
  "This covers only the client's shared skills you may use. Check scripts, apps, functions, unreadable files and pending requests by hand. Ask people to check their own skills and routines and any you can't open.";

export const References = Type.Object(
  {
    found: Type.Array(
      Type.Object({
        kind: Type.Enum(["skill"]),
        id: Type.String({ description: "The skill's name." }),
        uses: Type.String({ description: "The old command, file, or setting it names." }),
        now: Type.String({ description: "What to do instead." }),
      }),
    ),
    manual: Type.String({ description: "What this didn't look at. Tell the person." }),
  },
  {
    description:
      "Shared skills that name something this version changed. Someone should review each: it may be fine already. skill.upgrade doesn't change them, and they don't stop it.",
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

/** A skill Dipper can't check has no known audience, so it is left out: its problems show elsewhere. */
async function inSkills({ repoDir, person }: Context): Promise<Found[]> {
  const { skills } = await readSkills(repoDir);
  return skills
    .flatMap(({ checked: { skill, legacy } }) => skill ?? legacy ?? [])
    .filter((skill) => skill.kind === "client" && isFor(skill, person))
    .flatMap((skill) => oldWaysIn("skill", skill.name, skillTexts(skill)));
}

export async function staleReferences(context: Context): Promise<References> {
  return { found: await inSkills(context), manual: MANUAL };
}
