// The guidance people saved for changing an app, as the agent reads it just before its first
// change (concept/skills.md#scoped-skills).
import { escapeClosingTag } from "../chat/closing-tag.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { resolveScopedSkills, type ResolvedSkills } from "./skill-authority.ts";
import { subjectResolver } from "./subjects.ts";

export interface Guidance {
  readonly text: string;
  /** Set when nobody is there to settle it, so the change can't go ahead at all. */
  readonly stop: boolean;
}

type Matched = ResolvedSkills["applied"][number];

const listed = (skills: readonly Matched[]): string =>
  skills
    .map(
      ({ name, instruction, fullAvailable }) =>
        `- ${name}: ${instruction}${fullAvailable ? ` (skill.get has the full steps of ${name}.)` : ""}`,
    )
    .join("\n");

function textOf(found: ResolvedSkills, unattended: boolean): string | undefined {
  if (found.status === "ready") {
    return found.applied.length === 0
      ? undefined
      : `People here saved this for changing it. Follow it, and say so if the request goes against it:\n${listed(found.applied)}`;
  }
  if (unattended) {
    return "The guidance saved for changing it needs a person to settle it, and nobody is here to. Leave it as it is and say so in the report.";
  }
  if (found.reason === "needs_upgrade") {
    return "Guidance is saved for changing it, but it is in an older format that Dipper can't follow yet. Tell the person that a developer can convert it with context.upgrade, and ask whether to go ahead without it.";
  }
  return found.status === "conflict"
    ? `One of these covers the whole workspace and another only this. If they disagree about the change asked for, ask the person which to follow this time. Otherwise follow them all:\n${listed(found.conflicts)}`
    : "Too much guidance is saved for changing it to read at once. Tell the person, and ask whether to go ahead without it.";
}

/** The app's permanent reference, whether it is an app or a notebook. */
async function appSubjects(context: Context, app: string | undefined) {
  if (app === undefined) {
    return [];
  }
  const resolve = await subjectResolver(context);
  const found =
    (await resolve({ kind: "app", name: app })) ?? (await resolve({ kind: "analysis", name: app }));
  return found === undefined ? [] : [{ kind: found.kind, id: found.id }];
}

/** What to know before changing the app, or before making a new one when none is named. */
export async function guidanceFor(
  context: Context,
  app: string | undefined,
  unattended: boolean,
): Promise<Guidance | undefined> {
  let found: ResolvedSkills;
  try {
    const subjects = await appSubjects(context, app);
    found = await resolveScopedSkills(context, { subjects, task: "edit", unattended });
  } catch (error) {
    // The change itself says what is wrong with the person's access.
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
  const text = textOf(found, unattended);
  return text === undefined
    ? undefined
    : {
        text: escapeClosingTag(text, "guidance"),
        stop: unattended && found.status !== "ready",
      };
}
