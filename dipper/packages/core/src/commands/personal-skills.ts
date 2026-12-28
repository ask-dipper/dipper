import type { Static, TSchema } from "typebox";
import { defineCommand, type Command, type Context } from "../command.ts";
import { ItemKey, Share, Versioned } from "../library/share-schema.ts";
import {
  SkillDetail,
  CreateSkill,
  CopySkill,
  EditSkill,
  SwitchSkill,
} from "../skills/personal-schema.ts";
import { inspectSkill } from "../skills/inspect.ts";
import { createPersonal, sharePersonal, deletePersonal } from "../skills/personal-writes.ts";
import { updateSkill } from "../skills/workspace.ts";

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
    "Shares your live personal method with the chosen people or groups. Use workspace false and empty lists to revoke.",
    Share,
    SkillDetail,
    sharePersonal,
  ),
  writeSkill(
    "skill.delete",
    "Deletes a personal skill you own. Independent copies remain.",
    Versioned,
    ItemKey,
    deletePersonal,
  ),
  writeSkill(
    "skill.copy",
    "Copies an accessible method and inputs privately, without files, readers, checks or future changes.",
    CopySkill,
    SkillDetail,
    createPersonal,
  ),
  writeSkill(
    "skill.edit",
    "Updates the title, description and steps for everyone with access. Show the changes and current audience first.",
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
];
