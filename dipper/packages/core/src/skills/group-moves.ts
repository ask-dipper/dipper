// Personal skills are shared by group name and kept outside the client repo, so a group's rename or
// removal changes them here (concept/access.md#renaming-and-removing-a-group).
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { changeLibrary } from "../library/db.ts";
import { personalSkills } from "./personal.ts";

/**
 * Has every personal skill shared with the group follow its new name, or stop being shared with it
 * when `to` is undefined, so a later group by the old name is shown none of them. Run it once
 * access.yaml is changed: the two can't be saved as one, so a failure here says so.
 */
export function moveSharedGroup(context: Context, name: string, to: string | undefined): void {
  if (context.libraryDir === undefined) {
    return;
  }
  try {
    changeLibrary(context, (db) => {
      for (const skill of personalSkills.all(db)) {
        const { audience, version } = skill;
        if (audience.groups.includes(name)) {
          const groups = new Set(
            audience.groups.flatMap((each) => (each === name ? (to ?? []) : each)),
          );
          personalSkills.put(db, skill.id, {
            ...skill,
            audience: { ...audience, groups: [...groups] },
            version: version + 1,
          });
        }
      }
    });
  } catch (error) {
    throw new CommandError(
      "upstream",
      `access.yaml is changed, but Dipper couldn't change the personal skills shared with ${name}, which still name it. Their owners can share them again with skill.share.`,
      { cause: error },
    );
  }
}
