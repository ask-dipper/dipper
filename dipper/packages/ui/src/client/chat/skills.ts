// Skills to run from the web app (concept/skills.md#how-they-run): typing / at the start of the
// ask box lists the skills the person can run, and search lists them as actions. Running one sends
// /name. Dipper asks for missing required information before following the
// skill's steps. The same menu lists /new, the chat's own command, which starts a new conversation
// and sends nothing.
import type { SkillSummary } from "@dipper/core/browser";

/** Start the same conversation from a shortcut, search or the slash menu. */
export function runSkill(name: string): string {
  return `/${name}`;
}

/** What the name of each app template's skill starts with. No list of skills has these. */
const TEMPLATE = "template-";

/**
 * What a skill is called where people read it: its name as words, such as "Weekly review" for
 * weekly-review. The /name stays where it is typed and in the message that runs it.
 */
export function skillTitle(name: string): string {
  const template = name.startsWith(TEMPLATE) ? `${name.slice(TEMPLATE.length)} template` : name;
  const words = template.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * What a starter reads as: `Run the "Weekly review" skill` for one that runs a skill, else its own
 * words.
 */
export function starterLabel(text: string): string {
  const name = /^\/([a-z0-9-]+)$/.exec(text)?.[1];
  return name === undefined || text === NEW_CHAT ? text : `Run the "${skillTitle(name)}" skill`;
}

/** The skill a message runs, and the rest of its words, when it starts with one of the skills or a template’s. */
export function skillRun(
  text: string,
  skills: readonly SkillSummary[],
): { readonly name: string; readonly rest: string } | undefined {
  const length = skillNameLength(text);
  const typed = text.slice(1, length);
  const runs = typed.startsWith(TEMPLATE) || skills.some(({ name }) => name === typed);
  return runs ? { name: typed, rest: text.slice(length).trimStart() } : undefined;
}

/** What follows the / when the box holds only a / and the start of a skill's name. */
export function slashTyped(text: string): string | undefined {
  return /^\/([a-z0-9-]*)$/.exec(text)?.[1];
}

/** How long the /name a text starts with is, which runs a skill. 0 when it starts with none. */
export function skillNameLength(text: string): number {
  return /^\/[a-z0-9-]+/.exec(text)?.[0].length ?? 0;
}

/** The skills whose name holds what was typed after the /, in name order. */
function skillsMatching(skills: readonly SkillSummary[], typed: string): readonly SkillSummary[] {
  return skills.filter(({ name }) => name.includes(typed));
}

/** What starts a new conversation when it is all the box holds. */
export const NEW_CHAT = "/new";

/** Whether the text is the command that starts a new conversation, and nothing more. */
export const startsNew = (text: string): boolean => text.trim() === NEW_CHAT;

/** A row of the / menu: the chat's own command, or a skill to run. */
export type SlashOption =
  { readonly kind: "new" } | { readonly kind: "skill"; readonly skill: SkillSummary };

/**
 * The / menu for what was typed after the /: the command that starts a new conversation, where the
 * box can start one, then the skills that match.
 */
export function slashOptions(
  skills: readonly SkillSummary[],
  typed: string,
  canStartNew: boolean,
): readonly SlashOption[] {
  const command: SlashOption[] =
    canStartNew && NEW_CHAT.slice(1).startsWith(typed) ? [{ kind: "new" }] : [];
  return [
    ...command,
    ...skillsMatching(skills, typed).map((skill): SlashOption => ({ kind: "skill", skill })),
  ];
}
