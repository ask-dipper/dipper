// Skills that used to apply by themselves. Nothing follows one now: how an app must be changed is
// written on the app or in the workspace's settings (concept/apps.md#instructions).
import type { CheckedSkill, Skill } from "./file.ts";

/** Where the words of a skill that applied by itself go now. */
function whereItGoes({ applies, groups }: Skill): string {
  const place =
    applies?.subjects?.some(({ kind }) => kind !== "workspace") === true
      ? "the instructions of the app it was for"
      : "the workspace's instructions setting, or one app's instructions";
  const limited =
    groups === undefined
      ? ""
      : ` Only some groups could read this skill (${groups.join(", ")}), but everyone who can open an app can read its instructions, so check its words before you move them.`;
  return `Skills no longer apply by themselves, so Dipper ignores this one. Move its text to ${place}, then delete this file. Or make it a skill people ask for: take type, activation and applies out of its front matter.${limited}`;
}

/** The check of a skill, where one that applied by itself is a problem and never a skill to run. */
export function asLeftover(checked: CheckedSkill): CheckedSkill {
  const found = checked.skill ?? checked.legacy;
  if (found?.activation !== "automatic") {
    return checked;
  }
  const { skill: _skill, warnings, ...rest } = checked;
  return { ...rest, warnings, problems: [whereItGoes(found)] };
}
