// Gives each automatic skill from before those were documents a type and a title. Its steps and
// summary, which people approved, stay as they are. It only plans: commands/context-upgrade.ts
// writes.
import { parseDocument, stringify } from "yaml";
import { MARKDOWN_PARTS } from "../parse.ts";
import type { UpgradePlan } from "../repo/upgrade-plan.ts";
import { checkSkill, skillFile, type Skill } from "./file.ts";
import { readSkills } from "./repo.ts";

export async function planSkillUpgrade(repoDir: string): Promise<UpgradePlan> {
  const { skills } = await readSkills(repoDir);
  const plans = skills.flatMap(({ folder, checked: { legacy } }) =>
    legacy === undefined ? [] : [planSkill(folder, legacy)],
  );
  return {
    files: plans.map(({ change, derivedTitle }) => ({
      kind: "instruction",
      from: change.file,
      to: change.file,
      derivedTitle,
    })),
    changes: plans.map(({ change }) => change),
    problems: plans.flatMap(({ problems }) => problems),
  };
}

function planSkill(folder: string, legacy: Skill) {
  const file = skillFile(folder);
  const [, yaml = "", steps = ""] = MARKDOWN_PARTS.exec(legacy.text) ?? [];
  const doc = parseDocument(yaml);
  const derivedTitle = !doc.has("dipperTitle");
  doc.delete("dipperTitle");
  doc.delete("title");
  const added = stringify({ type: "instruction", title: legacy.title?.trim() }, { lineWidth: 0 });
  const text = `---\n${added}${doc.toString({ lineWidth: 0 })}---\n${steps}`;
  const { skill, problems } = checkSkill(folder, text);
  const change = { file, before: legacy.text, text };
  return {
    change,
    derivedTitle,
    problems:
      skill === undefined || skill.instructions !== legacy.instructions
        ? [{ file, problem: `It can't be converted: ${problems.join(" ")}` }]
        : [],
  };
}
