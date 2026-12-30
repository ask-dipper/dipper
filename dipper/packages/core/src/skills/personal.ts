import type { Context } from "../command.ts";
import { canRead } from "../library/audience.ts";
import { changeLibrary, records } from "../library/db.ts";
import type { Skill } from "./file.ts";
import { PersonalSkill } from "./personal-schema.ts";
import { Value } from "typebox/value";

export const personalSkills = records("personal-skills", PersonalSkill);

/** The runtime needs the method and inputs, never private sharing metadata or files. */
function runnable(row: PersonalSkill): Skill {
  const { name, title, description, instructions, inputs } = row;
  return {
    kind: "personal",
    name,
    title,
    description,
    instructions,
    ...(inputs.length === 0 ? {} : { inputs }),
    file: row.id,
    text: instructions,
  };
}

/**
 * Swaps a renamed metric's name in everyone's skills, switched off ones included, and returns those
 * it changed. The new version makes an open edit look again.
 */
export function renamePersonal(ctx: Context, swap: (text: string) => string): PersonalSkill[] {
  if (ctx.libraryDir === undefined) {
    return [];
  }
  return changeLibrary(ctx, (db) =>
    personalSkills.all(db).filter((row) => {
      const text = {
        title: swap(row.title),
        description: swap(row.description),
        instructions: swap(row.instructions),
      };
      const next = { ...row, ...text, version: row.version + 1 };
      const same =
        text.title === row.title &&
        text.description === row.description &&
        text.instructions === row.instructions;
      if (same || !Value.Check(PersonalSkill, next)) {
        return false;
      }
      personalSkills.put(db, row.id, next);
      return true;
    }),
  );
}

/**
 * Keeps the skills of someone who left under another name, still shared as they were, and takes the
 * person out of those shared with them. Each has a new version, so no open edit undoes it.
 */
export function retirePersonal(
  ctx: Pick<Context, "libraryDir">,
  person: string,
  former: string,
): void {
  if (ctx.libraryDir === undefined) {
    return;
  }
  changeLibrary(ctx, (db) => {
    for (const row of personalSkills.all(db)) {
      const { owner, audience } = row;
      if (owner !== person && !audience.people.includes(person)) {
        continue;
      }
      personalSkills.put(db, row.id, {
        ...row,
        owner: owner === person ? former : owner,
        audience: { ...audience, people: audience.people.filter((each) => each !== person) },
        version: row.version + 1,
      });
    }
  });
}

/** Changes the groups skills are shared with. `change` gives the new ones, or undefined for none. */
export function regroupPersonal(
  ctx: Pick<Context, "libraryDir">,
  change: (groups: readonly string[]) => string[] | undefined,
): void {
  if (ctx.libraryDir === undefined) {
    return;
  }
  changeLibrary(ctx, (db) => {
    for (const row of personalSkills.all(db)) {
      const groups = change(row.audience.groups);
      if (groups !== undefined) {
        const audience = { ...row.audience, groups };
        personalSkills.put(db, row.id, { ...row, audience, version: row.version + 1 });
      }
    }
  });
}

export function personalMethods(ctx: Pick<Context, "person" | "libraryDir">): Skill[] {
  return personalSkills
    .list(ctx)
    .filter((row) => row.enabled && canRead(ctx, row))
    .map(runnable);
}
