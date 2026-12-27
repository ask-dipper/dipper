// Pure helpers for scoped skill length budgets (concept/skills.md#scoped-skills).
import type { SubjectRef } from "../repo/subject.ts";
import type { Skill } from "./file.ts";

/** Combined word budget for automatic instructions loaded together at task time. */
export const MAX_COMBINED_AUTO_WORDS = 600;

export const shortInstruction = (skill: Pick<Skill, "summary" | "instructions">): string => {
  if (skill.summary !== undefined) {
    return skill.summary.trim();
  }
  const first = skill.instructions.split(/\n\s*\n/u)[0]?.trim() ?? "";
  return first.length > 400 ? `${first.slice(0, 397)}...` : first;
};

export const wordCount = (text: string): number =>
  text.split(/\s+/u).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;

export const subjectKey = ({ kind, id }: SubjectRef): string => `${kind}:${id}`;

/** Warns before publication if combined automatic instructions for overlapping subjects exceed the budget. */
export function combinedLengthWarnings(
  existing: readonly Skill[],
  candidate: Skill | undefined,
): string[] {
  if (candidate === undefined || candidate.activation !== "automatic") {
    return [];
  }
  const scopeKeys = new Set((candidate.applies?.subjects ?? []).map(subjectKey));
  const peers = existing.filter(
    (other) =>
      other.name !== candidate.name &&
      other.activation === "automatic" &&
      other.disabled !== true &&
      (scopeKeys.size === 0 ||
        (other.applies?.subjects ?? []).length === 0 ||
        (other.applies?.subjects ?? []).some((ref) => scopeKeys.has(subjectKey(ref)))),
  );
  const total = [candidate, ...peers].reduce(
    (sum, item) => sum + wordCount(shortInstruction(item)),
    0,
  );
  if (total <= MAX_COMBINED_AUTO_WORDS) {
    return [];
  }
  return [
    `Combined automatic instructions for this scope total ${String(total)} words (limit ${String(MAX_COMBINED_AUTO_WORDS)}). Shorten summaries so tasks won't pause at runtime.`,
  ];
}
