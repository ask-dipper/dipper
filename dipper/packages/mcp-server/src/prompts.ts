// Skills as MCP prompts (concept/external-mcp.md, concept/skills.md#how-they-run): each skill the
// person can run is a prompt, so hosts that show prompts list them as commands. Prompts aren't
// tools, so a new skill doesn't change the tool list. A skill's inputs are the prompt's arguments,
// so the host asks them first (concept/skills.md#inputs).
import {
  draft2020,
  escapeAttribute,
  escapeClosingTag,
  runCommand,
  skillAnswers,
  skillsFor,
  type Skill,
} from "@dipper/core";
import {
  ProtocolError,
  ProtocolErrorCode,
  type GetPromptResult,
  type McpServer,
} from "@modelcontextprotocol/server";
import Type from "typebox";
import { Value } from "typebox/value";
import { jsonSchema, type ContextResult } from "./tools.ts";

const Loaded = Type.Object({
  name: Type.String(),
  kind: Type.Union([Type.Literal("built-in"), Type.Literal("client")]),
  file: Type.String(),
  instructions: Type.String(),
});

const Given = Type.Record(Type.String(), Type.Unknown());

/** When the server opens, register only the skills the person can run. */
export async function addSkillPrompts(
  server: McpServer,
  personContext: () => Promise<ContextResult>,
): Promise<void> {
  const opened = await personContext();
  if ("error" in opened) {
    return;
  }
  for (const skill of await skillsFor(opened.context)) {
    const { name, description, inputs = [] } = skill;
    if (inputs.length === 0) {
      server.registerPrompt(name, { title: name, description }, async () =>
        skillPrompt(name, personContext, []),
      );
      continue;
    }
    server.registerPrompt(
      name,
      { title: name, description, argsSchema: jsonSchema(draft2020(argsOf(inputs))) },
      async (args) => skillPrompt(name, personContext, answersOf(inputs, args)),
    );
  }
}

type Inputs = NonNullable<Skill["inputs"]>;

/** The skill's inputs as the prompt's arguments: each a string, described by its question. */
function argsOf(inputs: Inputs) {
  return Type.Object(
    Object.fromEntries(
      inputs.map(({ name, prompt, required }) => {
        const answer = Type.String({ description: prompt });
        return [name, required ? answer : Type.Optional(answer)];
      }),
    ),
  );
}

/**
 * Each answer the host sent under its question, as the web app sends them. Empty ones are left out.
 * The SDK doesn't check the arguments (see jsonSchema), so this does: as in the web app, the skill
 * doesn't run until each required input has an answer, and every answer must be text.
 */
function answersOf(inputs: Inputs, args: unknown): string[] {
  const given = Value.Check(Given, args) ? args : {};
  const problems = inputs.flatMap((input) => problemWith(input, given[input.name]));
  if (problems.length > 0) {
    const message = `Invalid arguments: ${problems.join("; ")}`;
    throw new ProtocolError(ProtocolErrorCode.InvalidParams, message);
  }
  return skillAnswers(inputs.map(({ name, prompt }) => ({ prompt, answer: textOf(given[name]) })));
}

/** What is wrong with the host's answer to one input, if anything. */
function problemWith({ name, prompt, required }: Inputs[number], answer: unknown): string[] {
  if (answer !== undefined && typeof answer !== "string") {
    return [`${name} must be text`];
  }
  if (required && textOf(answer).trim() === "") {
    return [`${name} is required (${prompt})`];
  }
  return [];
}

const textOf = (answer: unknown): string => (typeof answer === "string" ? answer : "");

/**
 * The skill's steps as the person's message. skill.get loads them, so its access check applies
 * when the prompt is fetched, and the call is recorded like any other. The person's access is asked
 * for again here, since a local connection outlives a change to access.yaml.
 */
async function skillPrompt(
  name: string,
  personContext: () => Promise<ContextResult>,
  answers: readonly string[],
): Promise<GetPromptResult> {
  const opened = await personContext();
  if ("error" in opened) {
    throw new Error(`forbidden: ${opened.error}`);
  }
  const envelope = await runCommand("skill.get", { name }, opened.context);
  if (!envelope.ok) {
    throw new Error(`${envelope.error.code}: ${envelope.error.message}`);
  }
  const skill = Value.Parse(Loaded, envelope.result);
  const steps = escapeClosingTag(skill.instructions, "skill");
  const source =
    skill.kind === "built-in"
      ? "Dipper ships this built-in skill."
      : "The brand's admins and developers wrote this skill in their Dipper repo.";
  const text = [
    `Run the Dipper skill ${skill.name}. ${source} Use the Dipper tools available on this connection.`,
    ...answers,
    `<skill name="${escapeAttribute(skill.name)}" file="${escapeAttribute(skill.file)}">\n${steps}\n</skill>`,
  ].join("\n\n");
  return {
    description: `Dipper skill ${skill.name}`,
    messages: [{ role: "user", content: { type: "text", text } }],
  };
}
