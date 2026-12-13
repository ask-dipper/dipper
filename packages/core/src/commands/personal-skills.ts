import { defineCommand } from "../command.ts";
import { ItemKey, Versioned, Share } from "../discover/share-schema.ts";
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

const base = { role: "viewer", mcp: false } as const;
const review = { ...SKILL_WRITERS, mcp: false } as const;
export const personalSkillCommands = [
  defineCommand({
    ...base,
    name: "skill.inspect",
    description:
      "Shows the current method, its audience and status for a skill in Discover. Review only. Use skill.get to run one.",
    input: ItemKey,
    output: SkillDetail,
    effects: "read",
    run: async (input, ctx) => ({ result: await inspectSkill(ctx, input.id) }),
  }),
  defineCommand({
    ...base,
    name: "skill.create",
    description:
      "Saves a personal skill privately after reviewing the method and intended audience. Share separately.",
    input: CreateSkill,
    output: SkillDetail,
    effects: "write",
    run: async (input, ctx) => ({ result: await createPersonal(ctx, input) }),
  }),
  defineCommand({
    ...base,
    name: "skill.copy",
    description:
      "Copies an accessible method and inputs privately, without files, notes, readers, checks or future changes.",
    input: CopySkill,
    output: SkillDetail,
    effects: "write",
    run: async (input, ctx) => ({ result: await createPersonal(ctx, input) }),
  }),
  defineCommand({
    ...base,
    name: "skill.share",
    description:
      "Shares your live personal method and shared notes with the chosen people or groups. Use workspace false and empty lists to revoke.",
    input: Share,
    output: SkillDetail,
    effects: "write",
    run: async (input, ctx) => ({ result: await sharePersonal(ctx, input) }),
  }),
  defineCommand({
    ...base,
    name: "skill.edit",
    description:
      "Updates the title, description and steps for everyone with access. Show the changes and current audience first. This withdraws a pending request.",
    input: EditSkill,
    output: SkillDetail,
    effects: "write",
    run: async (input, ctx) => ({ result: await updateSkill(ctx, input) }),
  }),
  defineCommand({
    ...base,
    name: "skill.switch",
    description:
      "Enables or disables a method for everyone with access. Only the owner or, for workspace skills and presets, admins and developers can change this.",
    input: SwitchSkill,
    output: SkillDetail,
    effects: "write",
    run: async (input, ctx) => ({ result: await updateSkill(ctx, input) }),
  }),
  defineCommand({
    ...base,
    name: "skill.request",
    description:
      "Submits your current method for workspace approval. Only admins and developers can review it.",
    input: Versioned,
    output: SkillDetail,
    effects: "write",
    run: async (input, ctx) => ({ result: await requestReview(ctx, input, true) }),
  }),
  defineCommand({
    ...base,
    name: "skill.withdraw",
    description: "Withdraws your pending skill from workspace review.",
    input: Versioned,
    output: SkillDetail,
    effects: "write",
    run: async (input, ctx) => ({ result: await requestReview(ctx, input, false) }),
  }),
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
  defineCommand({
    ...base,
    name: "skill.delete",
    description:
      "Deletes a personal skill you own and its exclusive notes. Independent copies remain.",
    input: Versioned,
    output: ItemKey,
    effects: "write",
    run: async (input, ctx) => ({ result: await deletePersonal(ctx, input) }),
  }),
];
