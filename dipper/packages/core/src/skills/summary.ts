// What skill.list gives for each skill (concept/skills.md#how-they-run): its name, what it does
// and when to use it, and the inputs it asks for before it runs, when it declares any. The web app
// lists them in the chat's / menu and in search.
import Type, { type Static } from "typebox";
import { OutputColumns } from "../ai-calls/output.ts";
import { Audience } from "../library/share-schema.ts";

export const SkillName = Type.String({
  pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
  maxLength: 64,
  description: "The skill's name, such as weekly-review.",
});

/** Something a skill asks the person before it runs (concept/skills.md#inputs). */
export const SkillInput = Type.Object({
  name: Type.String(),
  prompt: Type.String(),
  required: Type.Boolean(),
});
export type SkillInput = Static<typeof SkillInput>;

export type SkillOutput = Static<typeof OutputColumns>;

export const SkillSummary = Type.Object({
  name: Type.String(),
  kind: Type.Union([Type.Literal("built-in"), Type.Literal("client"), Type.Literal("personal")], {
    description:
      "built-in when the skill ships with Dipper, client when it is in the client repo, personal for a method a person owns and can share. A client skill with a built-in skill's name replaces it.",
  }),
  title: Type.Optional(Type.String()),
  description: Type.String(),
  inputs: Type.Optional(Type.Array(SkillInput)),
  output: Type.Optional(OutputColumns),
  builds: Type.Optional(
    Type.Literal(true, {
      description:
        "True when the skill builds something over many steps, such as an app or a cube.",
    }),
  ),
  off: Type.Optional(
    Type.Literal(true, {
      description: "True when the skill is switched off, returned when include_off is true.",
    }),
  ),
  audience: Type.Optional(
    Type.String({ description: "Who can run the skill, returned when include_off is true." }),
  ),
  canChange: Type.Optional(
    Type.Boolean({
      description:
        "Whether the person can switch or remove the skill, returned when include_off is true.",
    }),
  ),
});
export type SkillSummary = Static<typeof SkillSummary>;

export const SavedSkill = Type.Object({
  text: Type.String({ description: "The whole SKILL.md." }),
  version: Type.Optional(
    Type.Integer({ description: "On a personal skill, what skill.save needs to change it." }),
  ),
  enabled: Type.Boolean(),
  author: Type.String(),
  audience: Type.String({ description: "Who can run it." }),
  sharing: Type.Optional(Audience),
  canChange: Type.Boolean(),
});
export type SavedSkill = Static<typeof SavedSkill>;

export const SkillDetail = Type.Object({
  ...SkillSummary.properties,
  file: Type.String(),
  instructions: Type.String(),
  saved: Type.Optional(SavedSkill),
});
export type SkillDetail = Static<typeof SkillDetail>;

/** What a person answered to one of a skill's inputs. */
interface SkillAnswer {
  readonly prompt: string;
  readonly answer: string;
}

/**
 * The answers as the message that runs a skill carries them (concept/skills.md#inputs), from a
 * routine or an MCP prompt: each under its question. An empty answer is left out.
 */
export function skillAnswers(answers: readonly SkillAnswer[]): string[] {
  return answers.flatMap(({ prompt, answer }) =>
    answer.trim() === "" ? [] : [`${prompt}\n${answer.trim()}`],
  );
}
