import type { Static, TSchema } from "typebox";
import { defineCommand, type Command, type Context } from "../command.ts";
import { ItemKey, Share, Versioned } from "../library/share-schema.ts";
import {
  SkillDetail,
  CreateSkill,
  CopySkill,
  EditSkill,
  ReviewSkill,
  SwitchSkill,
} from "../skills/personal-schema.ts";
import { inspectSkill } from "../skills/inspect.ts";
import {
  createPersonal,
  sharePersonal,
  requestReview,
  deletePersonal,
} from "../skills/personal-writes.ts";
import { reviewSkill, updateSkill } from "../skills/workspace.ts";
import { SKILL_WRITERS } from "./skills.ts";

type SkillCommand = <const I extends TSchema, const O extends TSchema>(
  name: string,
  description: string,
  input: I,
  output: O,
  action: (context: Context, input: Static<I>) => Promise<Static<O>> | Static<O>,
) => Command;

// Personal skills are available to any viewer. Each action checks ownership and access.
function registration(effects: "read" | "write"): SkillCommand {
  return (name, description, input, output, action) =>
    defineCommand({
      name,
      description,
      input,
      output,
      effects,
      role: "viewer",
      mcp: false,
      run: async (payload, ctx) => ({ result: await action(ctx, payload) }),
    });
}

const readSkill = registration("read");
const writeSkill = registration("write");

const review = { ...SKILL_WRITERS, mcp: false } as const;
export const personalSkillCommands = [
  readSkill(
    "skill.inspect",
    "Shows the current method, audience and status for a skill. Use skill:<name> as its ID. To run it, use skill.get.",
    ItemKey,
    SkillDetail,
    async (ctx, { id }) => inspectSkill(ctx, id),
  ),
  writeSkill(
    "skill.create",
    "Saves a personal skill privately after reviewing the method and intended audience. Share separately.",
    CreateSkill,
    SkillDetail,
    createPersonal,
  ),
  writeSkill(
    "skill.share",
    "Shares your live personal method and shared notes with the chosen people or groups. Use workspace false and empty lists to revoke.",
    Share,
    SkillDetail,
    sharePersonal,
  ),
  writeSkill(
    "skill.delete",
    "Deletes a personal skill you own and its exclusive notes. Independent copies remain.",
    Versioned,
    ItemKey,
    deletePersonal,
  ),
  writeSkill(
    "skill.copy",
    "Copies an accessible method and inputs privately, without files, notes, readers, checks or future changes.",
    CopySkill,
    SkillDetail,
    createPersonal,
  ),
  writeSkill(
    "skill.edit",
    "Updates the title, description and steps for everyone with access. Show the changes and current audience first. This withdraws a pending request.",
    EditSkill,
    SkillDetail,
    updateSkill,
  ),
  writeSkill(
    "skill.switch",
    "Enables or disables a method for everyone with access. Only the owner or, for workspace skills and presets, admins and developers can change this.",
    SwitchSkill,
    SkillDetail,
    updateSkill,
  ),
  writeSkill(
    "skill.request",
    "Submits your current method for workspace approval. Give the person the returned skill ID to pass to an admin or developer for review.",
    Versioned,
    SkillDetail,
    async (ctx, input) => requestReview(ctx, input, true),
  ),
  writeSkill(
    "skill.withdraw",
    "Withdraws your pending skill from workspace review.",
    Versioned,
    SkillDetail,
    async (ctx, input) => requestReview(ctx, input, false),
  ),
  defineCommand({
    ...review,
    name: "skill.review",
    description:
      "Approves a submitted method for the entire workspace or declines it. Review the method first. Shared notes follow the method. Admins and developers only.",
    input: ReviewSkill,
    output: ItemKey,
    effects: "write",
    run: async (input, ctx) => ({ result: await reviewSkill(ctx, input) }),
  }),
];
