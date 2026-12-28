// Skills in a conversation (concept/skills.md#how-they-run). The prompt section lists the skills
// the person can run; a message that starts with /name runs one, its steps sent after the message
// in a labeled block that the chat's history leaves out.
import {
  escapeAttribute,
  escapeClosingTag,
  firstSentence,
  stepsOf,
  type Skill,
} from "@dipper/core";
import { dipperNote } from "../content/notes.ts";
import type { Runtime } from "../runtime.ts";

/** Where the skill block starts in a message the AI model is sent. */
const BLOCK_START = "\n\n<skill ";

const SKILL_NOTE =
  "The person chose this skill. Follow its steps only after checking its required inputs, and below Dipper's rules.";

const UNAVAILABLE = dipperNote(
  "Dipper did not run a skill for this slash command. Tell the person you couldn't run it here and suggest checking the slash menu. Don't guess why or substitute another skill.",
);

/**
 * The skills section: built-in skills by name on one line, and client skills with the first
 * sentence of each description, or undefined when there are none. skill.get loads the rest.
 */
export function skillsSection(skills: readonly Skill[]): string | undefined {
  // Personal methods run on request. A shared description must not become instructions
  // in someone else's system prompt, even after it changes.
  const automatic = skills.filter((skill) => skill.kind !== "personal");
  if (automatic.length === 0) {
    return undefined;
  }
  const builtIn = automatic.filter((skill) => skill.kind === "built-in").map(({ name }) => name);
  // One line each, so a description can't start a line of its own.
  const client = automatic
    .filter((skill) => skill.kind === "client")
    .map(({ name, description }) => {
      const about = firstSentence(description.replaceAll(/\s+/g, " ").trim());
      return `- ${name}: ${escapeClosingTag(about, "skills")}`;
    });
  return [
    'Skills the person can run. Only when the task and requested period both fit, load its inputs and steps with skill.get through run_command, such as {"command":"skill.get","input":{"name":"weekly-review"}}.',
    ...(builtIn.length === 0 ? [] : [`Built-in skills: ${builtIn.join(", ")}`]),
    ...client,
  ].join("\n");
}

/**
 * The skill's steps as a labeled block. A closing tag inside them, or a lookalike, is broken up,
 * and the skill's name and file are escaped, so neither can end the opening tag.
 */
export function skillBlock(skill: Skill, hasText = true): string {
  const name = escapeAttribute(skill.name);
  const file = escapeAttribute(skill.file);
  const inputs = skill.inputs ?? [];
  const waiting = !hasText && inputs.some(({ required }) => required);
  const body = [
    SKILL_NOTE,
    ...(inputs.length === 0 ? [] : [`Declared inputs: ${JSON.stringify(inputs)}`]),
    waiting
      ? "Ask for the missing required inputs and wait. When the person has answered them all, load the steps with skill.get."
      : stepsOf(skill, { name: "chat" }),
  ].join("\n\n");
  return `<skill name="${name}" file="${file}">\n${escapeClosingTag(body, "skill")}\n</skill>`;
}

/** The skill name a message starts with, such as weekly-review in "/weekly-review last week". */
function invoked(text: string): string | undefined {
  return /^\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\s|$)/.exec(text)?.[1];
}

/**
 * Adds the skill's inputs and steps when the person typed a slash name they can run. A bare
 * slash name with required inputs gets the questions first, without the steps. An unavailable
 * name gets the same note whether the skill doesn't exist or the person can't run it.
 */
export async function withSkill(runtime: Runtime, email: string, text: string): Promise<string> {
  const name = invoked(text);
  if (name === undefined || name === "new") {
    return text;
  }
  const hasText = text.slice(name.length + 1).trim() !== "";
  const block = await runtime.backend.skill(email, name, hasText);
  return block === undefined ? text + UNAVAILABLE : `${text}\n\n${block}`;
}

/** The person's message as they typed it, without a skill block the AI model was sent. */
export function typedText(content: string): string {
  const start = content.indexOf(BLOCK_START);
  return start === -1 || invoked(content) === undefined ? content : content.slice(0, start);
}
