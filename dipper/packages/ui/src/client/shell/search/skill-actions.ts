// Skills as search's actions (concept/skills.md#how-they-run): each runs its skill in a new
// conversation, as picking it from the chat's / menu does. Chat collects any missing details.
import type { SkillSummary } from "@dipper/core/browser";
import { SparklesIcon } from "lucide-react";
import { runSkill } from "../../chat/skills.ts";
import type { Action } from "./results.ts";

/** An action for each skill, which asks the chat to run it. */
export function skillActions(
  skills: readonly SkillSummary[],
  ask: (text: string) => void,
): Action[] {
  return skills.map(({ name, description }) => ({
    id: `skill:${name}`,
    title: `Run ${name.replaceAll("-", " ")}`,
    icon: SparklesIcon,
    note: description,
    aliases: [name, "skill"],
    run: () => {
      ask(runSkill(name));
    },
  }));
}
