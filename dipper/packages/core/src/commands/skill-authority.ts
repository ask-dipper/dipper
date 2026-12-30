// Scoped skill authority and task-time resolution (concept/skills.md#scoped-skills).
import { hasRole } from "../access/access.ts";
import { readApp } from "../apps/files.ts";
import { canEdit } from "../apps/permissions.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { SubjectRef } from "../repo/subject.ts";
import type { Skill } from "../skills/file.ts";
import { canRun, readSkills } from "../skills/repo.ts";
import {
  MAX_COMBINED_AUTO_WORDS,
  shortInstruction,
  subjectKey,
  wordCount,
} from "../skills/scoped.ts";
import { subjectResolver, type SubjectResolver } from "./subjects.ts";

async function canEditAllSubjects(
  context: Context,
  subjects: readonly SubjectRef[] | undefined,
  resolve: SubjectResolver,
): Promise<boolean> {
  if (subjects === undefined || subjects.length === 0) {
    return false;
  }
  for (const ref of subjects) {
    if (ref.kind !== "app" && ref.kind !== "analysis") {
      return false;
    }
    const resolved = await resolve(ref);
    if (resolved === undefined) {
      return false;
    }
    const checked = await readApp(context.repoDir, resolved.name, context.weekStart);
    if (checked?.ok !== true || !canEdit(checked.app, context.person)) {
      return false;
    }
  }
  return true;
}

async function editorAllows(
  context: Context,
  skill: Skill | undefined,
  existing: Skill | undefined,
): Promise<boolean> {
  const resolve = await subjectResolver(context);
  const allowedNew =
    skill === undefined ||
    ((skill.applies?.tasks?.length ?? 0) > 0 &&
      (await canEditAllSubjects(context, skill.applies?.subjects, resolve)));
  const allowedOld =
    existing === undefined ||
    (await canEditAllSubjects(context, existing.applies?.subjects, resolve));
  return allowedNew && allowedOld;
}

export async function requireSkillAuthority(
  context: Context,
  skill: Skill | undefined,
  existing?: Skill,
): Promise<void> {
  if (context.person.admin || hasRole(context.person, "developer")) {
    return;
  }
  if (!hasRole(context.person, "editor")) {
    throw new CommandError(
      "forbidden",
      "Only admins, developers, or editors of the scoped subject can publish a skill. Ask an admin or developer to with inbox.request.",
    );
  }
  if (!(await editorAllows(context, skill, existing))) {
    throw new CommandError(
      "forbidden",
      "Editors can directly publish only skills scoped to specific apps or notebooks they can edit and specific tasks. Ask an admin or developer to publish a broader one with inbox.request.",
    );
  }
}

interface MatchedSkill {
  readonly name: string;
  readonly scope: "workspace" | "subject";
  readonly instruction: string;
  readonly fullAvailable: boolean;
}

export interface ResolvedSkills {
  readonly status: "ready" | "conflict" | "paused";
  readonly reason?: "conflict" | "instructions_too_long" | "needs_upgrade";
  readonly applied: readonly MatchedSkill[];
  readonly conflicts: readonly MatchedSkill[];
  readonly totalWords: number;
  readonly note?: string;
}

function skillScope(skill: Skill): "workspace" | "subject" {
  const subjects = skill.applies?.subjects ?? [];
  return subjects.length === 0 || subjects.some((s) => s.kind === "workspace")
    ? "workspace"
    : "subject";
}

const taskMatches = (tasks: readonly string[] | undefined, task: string | undefined): boolean =>
  tasks === undefined || (task !== undefined && tasks.includes(task));

async function matchesTask(
  skill: Skill,
  askedSubjects: ReadonlySet<string>,
  task: string | undefined,
  resolve: SubjectResolver,
): Promise<boolean> {
  if (skill.activation !== "automatic" || skill.kind === "personal") {
    return false;
  }
  if (!taskMatches(skill.applies?.tasks, task)) {
    return false;
  }
  const subjects = skill.applies?.subjects ?? [];
  if (subjects.length === 0) {
    return true;
  }
  const resolved = await Promise.all(subjects.map(resolve));
  if (resolved.some((entry) => entry === undefined)) {
    return false;
  }
  return subjects.some((ref) => ref.kind === "workspace" || askedSubjects.has(subjectKey(ref)));
}

function resolveConflict(
  matched: readonly MatchedSkill[],
  unattended: boolean | undefined,
  choice: string | undefined,
): ResolvedSkills {
  if (unattended === true) {
    return {
      status: "paused",
      reason: "conflict",
      applied: [],
      conflicts: matched,
      totalWords: 0,
      note: "Workspace and subject instructions conflict while unattended; pausing the step.",
    };
  }
  const chosen = choice === undefined ? undefined : matched.find((m) => m.name === choice);
  if (chosen === undefined) {
    return {
      status: "conflict",
      reason: "conflict",
      applied: [],
      conflicts: matched,
      totalWords: 0,
      note: "Workspace and subject instructions conflict. Choose one for this task only; a lasting exception requires authority over the broader scope.",
    };
  }
  return {
    status: "ready",
    applied: [chosen],
    conflicts: matched,
    totalWords: wordCount(chosen.instruction),
    note: "Choice applies to this task only; a lasting exception requires authority over the broader scope.",
  };
}

function finalizeMatches(
  matched: readonly MatchedSkill[],
  unattended: boolean | undefined,
  choice: string | undefined,
): ResolvedSkills {
  if (matched.some((m) => m.scope === "workspace") && matched.some((m) => m.scope === "subject")) {
    return resolveConflict(matched, unattended, choice);
  }
  const totalWords = matched.reduce((sum, item) => sum + wordCount(item.instruction), 0);
  if (totalWords > MAX_COMBINED_AUTO_WORDS) {
    return {
      status: "paused",
      reason: "instructions_too_long",
      applied: [],
      conflicts: [],
      totalWords,
      note: `Matched instructions (${String(totalWords)} words) exceed the runtime budget (${String(MAX_COMBINED_AUTO_WORDS)} words). Pausing instead of dropping or paraphrasing instructions.`,
    };
  }
  return { status: "ready", applied: matched, conflicts: [], totalWords };
}

const NEEDS_UPGRADE: ResolvedSkills = {
  status: "paused",
  reason: "needs_upgrade",
  applied: [],
  conflicts: [],
  totalWords: 0,
  note: "Matched instructions are still in an older format. Pausing until a developer converts them with context.upgrade.",
};

export async function resolveScopedSkills(
  context: Context,
  input: {
    readonly subjects?: readonly SubjectRef[] | undefined;
    readonly task?: string | undefined;
    readonly unattended?: boolean | undefined;
    readonly choice?: string | undefined;
  },
): Promise<ResolvedSkills> {
  const resolve = await subjectResolver(context);
  const asked = new Set<string>();
  for (const ref of input.subjects ?? []) {
    if ((await resolve(ref)) !== undefined) {
      asked.add(subjectKey(ref));
    }
  }
  const { skills } = await readSkills(context.repoDir);
  const eligible = skills
    .flatMap(({ checked: { skill, legacy } }) => skill ?? legacy ?? [])
    .filter((skill) => canRun(skill, context.person));
  const old = new Set(skills.flatMap(({ checked: { legacy } }) => legacy ?? []));
  const matched: MatchedSkill[] = [];
  for (const skill of eligible) {
    if (await matchesTask(skill, asked, input.task, resolve)) {
      // Following it unread, or leaving it out unsaid, would each go against who approved it.
      if (old.has(skill)) {
        return NEEDS_UPGRADE;
      }
      const instruction = shortInstruction(skill);
      matched.push({
        name: skill.name,
        scope: skillScope(skill),
        instruction,
        fullAvailable: skill.instructions.length > instruction.length,
      });
    }
  }
  return finalizeMatches(matched, input.unattended, input.choice);
}
