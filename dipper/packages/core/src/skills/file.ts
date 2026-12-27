// One skill's file, skills/<name>/SKILL.md, in the Agent Skills format: YAML front matter with a
// name and a description, then the steps in Markdown (concept/skills.md#the-skill-file).
import Type, { type Static } from "typebox";
import { OutputColumns, wrongColumns } from "../ai-calls/output.ts";
import { checkYaml, MARKDOWN_PARTS } from "../parse.ts";
import { SubjectRef } from "../repo/subject.ts";
import type { SkillInput, SkillOutput } from "./summary.ts";

/** The longest the steps may be, since the agent reads them whole (concept/skills.md). */
const MAX_WORDS = 2000;

/** The Agent Skills standard's name rule: lowercase words joined by single hyphens. */
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_NAME = 64;
/** The most inputs a skill asks for. More is a form, not a question or two. */
const MAX_INPUTS = 5;
/** One line with something on it, since the answer goes on the line under it. */
const ONE_LINE = "^[^\\r\\n]*\\S[^\\r\\n]*$";

/** One input as the file writes it. Without `required`, the skill can't run until it's answered. */
const InputField = Type.Object(
  {
    name: Type.String({ pattern: NAME.source, maxLength: MAX_NAME }),
    prompt: Type.String({ pattern: ONE_LINE, maxLength: 200 }),
    required: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

const SkillActivation = Type.Enum(["explicit", "automatic"]);
type SkillActivation = Static<typeof SkillActivation>;

const SkillApplies = Type.Object(
  {
    subjects: Type.Optional(Type.Array(SubjectRef, { minItems: 1, maxItems: 20 })),
    tasks: Type.Optional(
      Type.Array(Type.String({ minLength: 1, maxLength: 64 }), { minItems: 1, maxItems: 10 }),
    ),
  },
  { additionalProperties: false },
);
type SkillApplies = Static<typeof SkillApplies>;

/**
 * The front matter Dipper reads. The standard's other fields, such as license and metadata, are
 * allowed and ignored, so the same file works in other agents.
 */
const FrontMatter = Type.Object({
  name: Type.String(),
  description: Type.String({ minLength: 1, maxLength: 1024 }),
  access: Type.Optional(
    Type.Object(
      { groups: Type.Array(Type.String({ minLength: 1 })) },
      { additionalProperties: false },
    ),
  ),
  applies: Type.Optional(SkillApplies),
  activation: Type.Optional(SkillActivation),
  summary: Type.Optional(Type.String({ minLength: 1, maxLength: 400 })),
  inputs: Type.Optional(Type.Array(InputField, { maxItems: MAX_INPUTS })),
  output: Type.Optional(OutputColumns),
  dipperTitle: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
  dipperEnabled: Type.Optional(Type.Boolean()),
});

/** Where a skill comes from: Dipper's code, or the client repo (concept/skills.md). */
type SkillKind = "built-in" | "client" | "personal";

/** Who may run a built-in skill: everyone, people who may draft apps, people who build, or admins. */
export type Audience = "everyone" | "editors" | "developers" | "admins";

/** A skill as commands and the agent read it. */
export interface Skill {
  readonly name: string;
  readonly kind: SkillKind;
  readonly title?: string;
  readonly disabled?: true;
  /** Who may run a built-in skill, by the commands it needs. Undefined for a client skill. */
  readonly audience?: Audience;
  readonly description: string;
  /** The groups that may run it. Undefined when everyone may. */
  readonly groups?: readonly string[] | undefined;
  /** Optional subject and task scope for task-time matching (concept/skills.md). */
  readonly applies?: SkillApplies;
  /** Explicit (default) or automatic at task time. Personal skills are always explicit. */
  readonly activation?: SkillActivation;
  /** Short exact instruction loaded at task time; full steps stay on demand via skill.get. */
  readonly summary?: string;
  /** What it asks the person before it runs, in order. Undefined when it asks nothing. */
  readonly inputs?: readonly SkillInput[];
  /** The columns of the table it closes with. Undefined when it promises none. */
  readonly output?: SkillOutput;
  /** Set on a built-in skill that builds something over many steps (concept/skills.md). */
  readonly builds?: true;
  /**
   * Its path in the client repo, such as skills/weekly-review/SKILL.md, or in Dipper's code for a
   * built-in skill, such as dipper:skills/set-up-dipper/SKILL.md.
   */
  readonly file: string;
  /** The whole file. */
  readonly text: string;
  /** The steps after the front matter. */
  readonly instructions: string;
}

/** What a check of one skill file found. The skill is there only when nothing is wrong. */
export interface CheckedSkill {
  readonly skill?: Skill;
  readonly problems: readonly string[];
  readonly warnings: readonly string[];
}

/** A skill file's path in the client repo. */
export function skillFile(name: string): string {
  return `skills/${name}/SKILL.md`;
}

/** Checks the text of the SKILL.md in the folder of that name. */
export function checkSkill(folder: string, text: string): CheckedSkill {
  const parts = MARKDOWN_PARTS.exec(text);
  if (parts === null) {
    return {
      problems: ["The skill needs front matter between --- lines, with a name and a description."],
      warnings: [],
    };
  }
  const [, yaml = "", body = ""] = parts;
  const checked = checkYaml(FrontMatter, yaml);
  const instructions = body.trim();
  const bodyProblems = checkSteps(instructions);
  if ("problems" in checked) {
    return { problems: [...checked.problems, ...bodyProblems], warnings: [] };
  }
  const { name, description, access, inputs = [], output = [] } = checked.value;
  const problems = [
    ...checkName(folder, name),
    ...checkInputs(inputs),
    ...wrongColumns(output).map((problem) => `The skill's output is wrong. ${problem}`),
    ...bodyProblems,
  ];
  const warnings = staleValues(instructions);
  if (problems.length > 0) {
    return { problems, warnings };
  }
  const skill: Skill = {
    name,
    kind: "client",
    description,
    groups: access?.groups,
    ...declared(checked.value),
    ...(inputs.length === 0 ? {} : { inputs: inputs.map(withRequired) }),
    file: skillFile(folder),
    text,
    instructions,
  };
  return { skill, problems, warnings };
}

function declared({
  output,
  dipperTitle,
  dipperEnabled,
  applies,
  activation,
  summary,
}: Static<typeof FrontMatter>): Pick<
  Skill,
  "output" | "title" | "disabled" | "applies" | "activation" | "summary"
> {
  return {
    ...(output === undefined ? {} : { output }),
    ...(dipperTitle === undefined ? {} : { title: dipperTitle }),
    ...(dipperEnabled === false ? { disabled: true } : {}),
    ...(applies === undefined ? {} : { applies }),
    ...(activation === undefined ? {} : { activation }),
    ...(summary === undefined ? {} : { summary }),
  };
}

function checkName(folder: string, name: string): string[] {
  const problems: string[] = [];
  if (!NAME.test(name) || name.length > MAX_NAME) {
    problems.push(
      `${name} isn't a skill name. Use lowercase letters, digits, and single hyphens, such as weekly-review, up to ${String(MAX_NAME)} characters.`,
    );
  }
  if (name !== folder) {
    problems.push(`The skill's name, ${name}, doesn't match its folder, ${folder}.`);
  }
  return problems;
}

/** An input is required unless the file says otherwise. */
function withRequired({ name, prompt, required = true }: Static<typeof InputField>): SkillInput {
  return { name, prompt, required };
}

function checkInputs(inputs: readonly { readonly name: string }[]): string[] {
  const names = inputs.map(({ name }) => name);
  const repeated = [...new Set(names.filter((name, at) => names.indexOf(name) !== at))];
  return repeated.map((name) => `The skill has more than one input named ${name}.`);
}

export function checkSteps(instructions: string): string[] {
  if (instructions === "") {
    return ["The skill has no steps after its front matter."];
  }
  const words = instructions.split(/\s+/).length;
  if (words > MAX_WORDS) {
    return [
      `The skill's steps are ${words.toLocaleString("en-US")} words. Keep them under ${MAX_WORDS.toLocaleString("en-US")}, since a long skill crowds the conversation.`,
    ];
  }
  return [];
}

/** Percentages and amounts, such as 8% or $1,200, which Dipper should calculate instead. */
const STALE = /\d+(?:\.\d+)?\s?%|[$€£]\s?\d[\d,]*(?:\.\d+)?/g;

function staleValues(instructions: string): string[] {
  const found = [...new Set(instructions.match(STALE) ?? [])];
  return found.length === 0
    ? []
    : [
        `The skill names values that go stale: ${found.join(", ")}. Name the metric and let Dipper calculate it.`,
      ];
}
