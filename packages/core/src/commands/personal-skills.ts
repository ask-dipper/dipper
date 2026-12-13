import { itemCommands, writeItem } from "../library/command.ts";
import { defineCommand } from "../command.ts";
import { ItemKey, Versioned } from "../discover/share-schema.ts";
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

const review = { ...SKILL_WRITERS, mcp: false } as const;
export const personalSkillCommands = [
  ...itemCommands("skill", CreateSkill, SkillDetail, {
    inspect: [
      "Shows the current method, its audience and status for a skill in Discover. Review only. Use skill.get to run one.",
      inspectSkill,
    ],
    create: [
      "Saves a personal skill privately after reviewing the method and intended audience. Share separately.",
      createPersonal,
    ],
    share: [
      "Shares your live personal method and shared notes with the chosen people or groups. Use workspace false and empty lists to revoke.",
      sharePersonal,
    ],
    remove: [
      "Deletes a personal skill you own and its exclusive notes. Independent copies remain.",
      deletePersonal,
    ],
  }),
  writeItem(
    "skill.copy",
    "Copies an accessible method and inputs privately, without files, notes, readers, checks or future changes.",
    CopySkill,
    SkillDetail,
    createPersonal,
  ),
  writeItem(
    "skill.edit",
    "Updates the title, description and steps for everyone with access. Show the changes and current audience first. This withdraws a pending request.",
    EditSkill,
    SkillDetail,
    updateSkill,
  ),
  writeItem(
    "skill.switch",
    "Enables or disables a method for everyone with access. Only the owner or, for workspace skills and presets, admins and developers can change this.",
    SwitchSkill,
    SkillDetail,
    updateSkill,
  ),
  writeItem(
    "skill.request",
    "Submits your current method for workspace approval. Only admins and developers can review it.",
    Versioned,
    SkillDetail,
    async (ctx, input) => requestReview(ctx, input, true),
  ),
  writeItem(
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
