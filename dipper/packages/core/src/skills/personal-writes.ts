import { personOf } from "../access/person.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { checkAudience } from "../library/audience.ts";
import { changeLibrary } from "../library/db.ts";
import { audienceText, onlyMe, type Audience } from "../library/share-schema.ts";
import { withWriteLock } from "../repo/lock.ts";
import { checkSkill, titleFromName } from "./file.ts";
import { personalId, personalSkills, type PersonalSkill } from "./personal.ts";
import { unavailable, workspaceSkill } from "./saved.ts";

interface Saved {
  readonly version: number;
  readonly warnings: string[];
}

const taken = (name: string): CommandError =>
  new CommandError("conflict", `Another skill is named ${name}. Pick another name.`);

/** Adds a personal skill, which only its owner can run, or changes one of their own. */
export async function savePersonal(
  context: Context,
  { name, text, version }: { name: string; text: string; version?: number },
): Promise<Saved> {
  const { skill, problems, warnings } = checkSkill(name, text);
  if (skill === undefined) {
    throw new CommandError("invalid_input", problems.join(" "));
  }
  if (skill.groups !== undefined) {
    throw new CommandError(
      "invalid_input",
      "Take access out of the file. skill.share says who else can run a personal skill.",
    );
  }
  if ((await workspaceSkill(context, name)) !== undefined) {
    throw taken(name);
  }
  const { title = titleFromName(name), description, instructions, inputs = [], output } = skill;
  const id = personalId(name);
  const owner = personOf(context);
  return changeLibrary(context, (db) => {
    const before = personalSkills.get(db, id);
    if (before !== undefined && before.owner !== owner) {
      throw taken(name);
    }
    if (before?.version !== version) {
      throw new CommandError(
        "conflict",
        "This skill changed. Read it again with skill.get and saved: true, and send its version.",
      );
    }
    const { audience = onlyMe(), enabled = true } = before ?? {};
    const next = (version ?? 0) + 1;
    personalSkills.put(db, id, {
      ...{ id, name, title, description, instructions, inputs: [...inputs] },
      ...(output === undefined ? {} : { output }),
      ...{ owner, audience, enabled, version: next },
    });
    return { version: next, warnings: [...warnings] };
  });
}

/** Changes who can run one of the person's own skills, or switches it on or off. */
export function patchPersonal(
  context: Context,
  name: string,
  patch: Partial<Pick<PersonalSkill, "enabled" | "audience">>,
): void {
  changeLibrary(context, (db) => {
    const row = ownSkill(personalSkills.get(db, personalId(name)), context, name);
    personalSkills.put(db, row.id, { ...row, ...patch, version: row.version + 1 });
  });
}

export async function sharePersonal(
  context: Context,
  name: string,
  audience: Audience,
): Promise<string> {
  return withWriteLock(
    context.repoDir,
    async () => {
      ownSkill(personalSkills.find(context, personalId(name)), context, name);
      const checked = await checkAudience(context, audience);
      patchPersonal(context, name, { audience: checked });
      return audienceText(checked);
    },
    { signal: context.signal },
  );
}

export function removePersonal(context: Context, name: string): void {
  changeLibrary(context, (db) => {
    personalSkills.remove(db, ownSkill(personalSkills.get(db, personalId(name)), context, name).id);
  });
}

function ownSkill(row: PersonalSkill | undefined, context: Context, name: string): PersonalSkill {
  if (row?.owner !== personOf(context)) {
    throw unavailable(name);
  }
  return row;
}
