import type { Context } from "../command.ts";
import { canRead } from "../discover/audience.ts";
import { records } from "../library/db.ts";
import type { Skill } from "./file.ts";
import { PersonalSkill } from "./personal-schema.ts";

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
export function personalMethods(ctx: Pick<Context, "person" | "libraryDir">): Skill[] {
  return personalSkills
    .list(ctx)
    .filter((row) => row.enabled && canRead(ctx, row))
    .map(runnable);
}
