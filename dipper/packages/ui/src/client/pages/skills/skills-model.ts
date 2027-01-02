// Pure helpers and presentation metadata for the Skills page.
import { nameInWords, type SkillSummary } from "@dipper/core/browser";
import { Building2Icon, SparklesIcon, UserIcon } from "lucide-react";
import type { Api, Session } from "../../api.ts";

export type SkillsApi = Pick<
  Api,
  "listSkills" | "getSkill" | "saveSkill" | "switchSkill" | "publishSkill" | "removeSkill"
>;

export type SkillKind = SkillSummary["kind"];
export type ScopeFilter = "all" | SkillKind;
export type GroupKey = "client" | "personal" | "built-in-everyday" | "built-in-builders";

export const MAX_ACTIVE_SKILLS = 50;

export const KIND_META: Record<
  SkillKind,
  { readonly label: string; readonly icon: typeof Building2Icon }
> = {
  client: { label: "Workspace", icon: Building2Icon },
  personal: { label: "Personal", icon: UserIcon },
  "built-in": { label: "Built-in", icon: SparklesIcon },
};

export const GROUP_META: Record<GroupKey, { readonly title: string }> = {
  client: { title: "Workspace skills" },
  personal: { title: "Personal skills" },
  "built-in-everyday": { title: "Built-in skills" },
  "built-in-builders": { title: "Builder skills" },
};

const GROUP_ORDER: readonly GroupKey[] = [
  "client",
  "personal",
  "built-in-everyday",
  "built-in-builders",
];

export const OUTPUT_TYPE_LABELS: Readonly<Record<string, string>> = {
  string: "Text",
  number: "Number",
  time: "Date",
  boolean: "Yes / No",
};

/** Readable title for a skill, falling back to its hyphenated name in words. */
export const skillTitle = (skill: Pick<SkillSummary, "name" | "title">): string =>
  skill.title ?? nameInWords(skill.name);

/** Title-cases a group name while keeping emails unchanged. */
function titleCaseGroup(group: string): string {
  const trimmed = group.trim();
  if (trimmed === "" || trimmed.includes("@")) {
    return trimmed;
  }
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/** Whether the session can manage workspace and built-in skills. */
export function managesWorkspaceSkills(session: Session | undefined): boolean {
  if (session === undefined || session.support === true) {
    return false;
  }
  return session.role === "developer" || session.admin;
}

export function matchesSkillQuery(skill: SkillSummary, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (q === "") {
    return true;
  }
  const normalized = q.startsWith("/") ? q.slice(1) : q;
  return (
    skill.name.toLowerCase().includes(normalized) ||
    skillTitle(skill).toLowerCase().includes(normalized) ||
    skill.description.toLowerCase().includes(normalized) ||
    (skill.audience ?? "").toLowerCase().includes(normalized)
  );
}

function groupKeyOf(skill: SkillSummary): GroupKey {
  if (skill.kind === "client") {
    return "client";
  }
  if (skill.kind === "personal") {
    return "personal";
  }
  return skill.builds === true ? "built-in-builders" : "built-in-everyday";
}

export function groupSkills(
  skills: readonly SkillSummary[],
): readonly (readonly [GroupKey, SkillSummary[]])[] {
  const buckets: Record<GroupKey, SkillSummary[]> = {
    client: [],
    personal: [],
    "built-in-everyday": [],
    "built-in-builders": [],
  };
  for (const skill of skills) {
    buckets[groupKeyOf(skill)].push(skill);
  }
  return GROUP_ORDER.filter((key) => buckets[key].length > 0).map(
    (key) => [key, buckets[key]] as const,
  );
}

export interface ScopeCounts {
  readonly all: number;
  readonly client: number;
  readonly personal: number;
  readonly "built-in": number;
}

export function countByKind(skills: readonly SkillSummary[], showOff: boolean): ScopeCounts {
  let client = 0;
  let personal = 0;
  let builtIn = 0;
  for (const skill of skills) {
    if (!showOff && skill.off === true) {
      continue;
    }
    if (skill.kind === "client") {
      client += 1;
    } else if (skill.kind === "personal") {
      personal += 1;
    } else {
      builtIn += 1;
    }
  }
  return { all: client + personal + builtIn, client, personal, "built-in": builtIn };
}

/** Picks a unique personal copy name and rewrites the front-matter `name:` line for skill.save. */
export function preparePersonalCopy(
  sourceName: string,
  sourceText: string,
  existingNames: ReadonlySet<string>,
): { readonly name: string; readonly text: string } {
  const base = `${sourceName}-copy`.slice(0, 58).replace(/-+$/, "");
  let candidate = base;
  let suffix = 2;
  while (existingNames.has(candidate)) {
    candidate = `${base}-${String(suffix)}`;
    suffix += 1;
  }
  const text = sourceText.replace(/^(---\r?\n[\s\S]*?^name:\s*).+$/m, `$1${candidate}`);
  return { name: candidate, text };
}

/** Splits an audience string like "marketing, finance" into tag labels when it lists groups. */
export function audienceTags(audience: string): readonly string[] | undefined {
  const lower = audience.toLowerCase();
  if (
    lower.startsWith("everyone") ||
    lower.startsWith("only ") ||
    lower.startsWith("shared ") ||
    lower === "editors" ||
    lower === "developers" ||
    lower === "admins"
  ) {
    return undefined;
  }
  const parts = audience
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");
  return parts.length > 0 ? parts.map(titleCaseGroup) : undefined;
}
