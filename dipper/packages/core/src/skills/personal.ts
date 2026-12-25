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
 * Swaps a renamed metric's name in everyone's skills, switched off and waiting for review
 * included, and returns those it changed. The new version makes an open edit or review look again.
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

export function personalMethods(ctx: Pick<Context, "person" | "libraryDir">): Skill[] {
  return personalSkills
    .list(ctx)
    .filter((row) => row.enabled && canRead(ctx, row))
    .map(runnable);
}
