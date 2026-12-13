import { randomBytes } from "node:crypto";
import type { Context } from "../command.ts";
import { personOf } from "../commands/person.ts";
import { CommandError } from "../errors.ts";
import { changeLibrary } from "../library/db.ts";
import { withWriteLock } from "../repo/lock.ts";
import { keepReaders, checkAudience } from "../discover/audience.ts";
import { onlyMe, type Share, type Versioned } from "../discover/share-schema.ts";
import { changeHomes, removeOwned } from "../notes/lifecycle.ts";
import { checkSteps } from "./file.ts";
import { inspectSkill, selectedSkill, unavailable, checkVersion } from "./inspect.ts";
import { personalSkills } from "./personal.ts";
import type {
  CreateSkill,
  CopySkill,
  PersonalSkill,
  SkillDetail,
  EditSkill,
} from "./personal-schema.ts";

export function checkedMethod(
  input: Pick<CreateSkill, "title" | "description" | "instructions">,
): Pick<CreateSkill, "title" | "description" | "instructions"> {
  const instructions = input.instructions.trim();
  const problems = checkSteps(instructions);
  if (problems.length > 0) {
    throw new CommandError("invalid_input", problems.join(" "));
  }
  return { title: input.title.trim(), description: input.description.trim(), instructions };
}

/** A stable slash command even when two people choose the same title, or the title changes. */
function slash(title: string) {
  const stem = title
    .toLowerCase()
    .slice(0, 42)
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${stem || "method"}-${randomBytes(8).toString("hex")}`;
}
async function saveNew(ctx: Context, input: CreateSkill, inputs: SkillDetail["inputs"]) {
  const name = slash(input.title);
  const id = `skill:${name}`;
  const item: PersonalSkill = {
    ...checkedMethod(input),
    name,
    id,
    owner: personOf(ctx),
    inputs,
    intendedAudience: input.intendedAudience.trim(),
    version: 1,
    pending: false,
    audience: onlyMe(),
    enabled: true,
  };
  changeLibrary(ctx, (db) => {
    personalSkills.put(db, id, item);
  });
  return inspectSkill(ctx, id);
}

export async function createPersonal(
  ctx: Context,
  input: CreateSkill | CopySkill,
): Promise<SkillDetail> {
  if (!("id" in input)) {
    return saveNew(ctx, input, []);
  }
  return withWriteLock(
    ctx.repoDir,
    async () => {
      const s = await selectedSkill(ctx, input);
      if (!s.canCopy) {
        throw unavailable();
      }
      return saveNew(
        ctx,
        {
          title: input.title,
          description: s.description,
          instructions: s.instructions,
          intendedAudience: "Only me",
        },
        s.inputs,
      );
    },
    { signal: ctx.signal },
  );
}

export function revisePersonal(
  ctx: Context,
  input: Versioned,
  patch: Partial<
    Pick<
      PersonalSkill,
      "title" | "description" | "instructions" | "pending" | "enabled" | "audience"
    >
  >,
  decline = false,
): void {
  changeLibrary(ctx, (db) => {
    const prev = personalSkills.get(db, input.id);
    if (!prev || (!decline && prev.owner !== personOf(ctx))) {
      throw unavailable();
    }
    checkVersion(prev, input);
    personalSkills.put(db, input.id, { ...prev, ...patch, version: prev.version + 1 });
  });
}
export function changePersonalMethod(ctx: Context, input: EditSkill): void {
  revisePersonal(ctx, input, { ...checkedMethod(input), pending: false });
  changeHomes(ctx, [input.id]);
}

export async function sharePersonal(ctx: Context, input: Share): Promise<SkillDetail> {
  return withWriteLock(
    ctx.repoDir,
    async () => {
      const s = await selectedSkill(ctx, input);
      if (!s.sharing) {
        throw unavailable();
      }
      const audience = await checkAudience(ctx, input.audience, false);
      revisePersonal(ctx, input, { audience });
      return inspectSkill(ctx, s.id);
    },
    { signal: ctx.signal },
  );
}
export async function requestReview(
  ctx: Context,
  input: Versioned,
  pending: boolean,
): Promise<SkillDetail> {
  return withWriteLock(
    ctx.repoDir,
    async () => {
      const s = await selectedSkill(ctx, input);
      if (!s.sharing) {
        throw unavailable();
      }
      if (s.pending === pending || (pending && !s.enabled)) {
        throw new CommandError(
          "conflict",
          "Only an enabled skill can be submitted once. Check its current approval status.",
        );
      }
      revisePersonal(ctx, input, { pending });
      return inspectSkill(ctx, s.id);
    },
    { signal: ctx.signal },
  );
}

export async function deletePersonal(ctx: Context, input: Versioned): Promise<{ id: string }> {
  return withWriteLock(
    ctx.repoDir,
    async () => {
      const row = personalSkills.find(ctx, input.id);
      if (!row || row.owner !== personOf(ctx)) {
        throw unavailable();
      }
      checkVersion(row, input);
      const rights = await keepReaders(ctx, row);
      changeLibrary(ctx, (db) => {
        personalSkills.remove(db, row.id);
        removeOwned(db, [row.id], rights);
      });
      return { id: row.id };
    },
    { signal: ctx.signal },
  );
}
