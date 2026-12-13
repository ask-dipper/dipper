import { createHash } from "node:crypto";
import { mayRun, type Context } from "../command.ts";
import { personOf } from "../commands/person.ts";
import { audienceFor, canRead } from "../discover/audience.ts";
import { CommandError } from "../errors.ts";
import { builtInSkills, skillHandoff } from "./built-in.ts";
import type { Skill } from "./file.ts";
import { readSkills } from "./repo.ts";
import { personalSkills } from "./personal.ts";
import type { PersonalSkill, SkillDetail } from "./personal-schema.ts";
import type { Versioned } from "../discover/share-schema.ts";
import { canRun } from "./repo.ts";

export const managesSkills = (ctx: Pick<Context, "person">): boolean =>
  mayRun(ctx.person, { role: "developer", orAdmin: true }) && !ctx.person.support;

function fromRecord(ctx: Context, row: PersonalSkill): SkillDetail[] {
  const own = row.owner === personOf(ctx);
  const hasAccess = canRead(ctx, row);
  const canReview = row.pending && managesSkills(ctx);
  if (!hasAccess && !canReview) {
    return [];
  }
  const { id, name, title, instructions, description, owner, version, inputs, enabled } = row;
  return [
    {
      id,
      name,
      title,
      instructions,
      description,
      inputs,
      enabled,
      version,
      kind: "personal",
      author: owner,
      pending: row.pending && (own || canReview),
      canReview,
      canSwitch: own,
      canEdit: own,
      canRun: hasAccess && enabled,
      hasAccess,
      canCopy: hasAccess,
      audience: hasAccess ? audienceFor(ctx, row) : "Submitted for review",
      ...(own ? { sharing: row.audience, intendedAudience: row.intendedAudience } : {}),
    },
  ];
}

function fileAudience(skill: Skill) {
  return skill.groups?.join(", ") ?? skill.audience ?? "Everyone in this workspace";
}
function fromFile(ctx: Context, skill: Skill, enabled: boolean): SkillDetail[] {
  const manager = managesSkills(ctx);
  const { disabled, ...active } = skill;
  const available = canRun(active, ctx.person) && skillHandoff(skill, ctx.surface) === undefined;
  if (!available || (!enabled && !manager)) {
    return [];
  }
  const { name, kind, description, instructions } = skill;
  const version =
    Number.parseInt(
      createHash("sha256").update(skill.text).update(String(enabled)).digest("hex").slice(0, 12),
      16,
    ) + 1;
  return [
    {
      id: `skill:${name}`,
      name,
      kind,
      version,
      title: skill.title ?? name.charAt(0).toUpperCase() + name.slice(1).replaceAll("-", " "),
      description,
      instructions,
      inputs: [...(skill.inputs ?? [])],
      author: kind === "built-in" ? "Dipper" : "Workspace",
      audience: fileAudience(skill),
      enabled,
      pending: false,
      canRun: enabled,
      canSwitch: manager,
      canReview: false,
      canEdit: kind === "client" && manager,
      hasAccess: true,
      canCopy: true,
    },
  ];
}

/** Review grants just the proposed method. Runtime and Context use their own access check. */
export async function skillDetails(ctx: Context): Promise<SkillDetail[]> {
  const { skills } = await readSkills(ctx.repoDir);
  const names = new Set(skills.map((s) => s.folder));
  const current = skills.flatMap(({ checked: { skill } }) =>
    skill === undefined ? [] : fromFile(ctx, skill, skill.disabled !== true),
  );
  const off = managesSkills(ctx)
    ? (await builtInSkills())
        .filter((s) => !names.has(s.name))
        .flatMap((s) => fromFile(ctx, s, false))
    : [];
  const mine = personalSkills
    .list(ctx)
    .filter((row) => !names.has(row.name))
    .flatMap((row) => fromRecord(ctx, row));
  return [...current, ...off, ...mine];
}
export function unavailable(): CommandError {
  return new CommandError("not_found", "This skill is unavailable.");
}
export async function inspectSkill(ctx: Context, id: string): Promise<SkillDetail> {
  const detail = (await skillDetails(ctx)).find((skill) => skill.id === id);
  if (!detail) {
    throw unavailable();
  }
  return detail;
}
export function checkVersion(row: Versioned, target: Versioned): void {
  if (row.id !== target.id || row.version !== target.version) {
    throw new CommandError(
      "conflict",
      "This skill changed. Review its current method and access first.",
    );
  }
}
export async function selectedSkill(ctx: Context, input: Versioned): Promise<SkillDetail> {
  const skill = await inspectSkill(ctx, input.id);
  checkVersion(skill, input);
  return skill;
}
