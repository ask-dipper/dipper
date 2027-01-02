import { parseDocument } from "yaml";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { withRepoChange } from "../model/change-repo.ts";
import { MARKDOWN_PARTS } from "../parse.ts";
import { printYaml } from "../repo/yaml-print.ts";
import { skillFile } from "./file.ts";
import { patchPersonal } from "./personal-writes.ts";
import { MAX_SKILLS, readSkills } from "./repo.ts";
import { managesSkills, unavailable, workspaceSkill } from "./saved.ts";
import { switchedOff } from "./switch.ts";

/** The skill's file, marked on or off in its front matter. */
function switchedFile(before: string | undefined, name: string, enabled: boolean): string {
  const parts = MARKDOWN_PARTS.exec(before ?? "");
  if (!parts) {
    throw unavailable(name);
  }
  const doc = parseDocument(parts[1] ?? "");
  doc.set("dipperEnabled", enabled);
  return `---\n${printYaml(doc)}---\n${parts[2] ?? ""}`;
}

async function presetConfig(
  ctx: Context,
  before: string | undefined,
  name: string,
  enabled: boolean,
) {
  const off = await switchedOff(ctx.repoDir);
  if (enabled && (await readSkills(ctx.repoDir)).skills.length >= MAX_SKILLS) {
    throw new CommandError("conflict", "Switch another preset off before enabling this one.");
  }
  const doc = parseDocument(before ?? "{}");
  if (doc.errors.length > 0) {
    throw new CommandError(
      "invalid_file",
      "Check the workspace configuration before switching presets.",
    );
  }
  doc.setIn(["skills", "off"], enabled ? off.filter((n) => n !== name) : [...off, name]);
  return printYaml(doc);
}

/** Switches a skill on or off for everyone who can run it: its owner's own, or the workspace's. */
export async function switchSkill(context: Context, name: string, enabled: boolean): Promise<void> {
  await withRepoChange(context, async (change) => {
    const found = await workspaceSkill(context, name);
    if (found === undefined) {
      patchPersonal(context, name, { enabled });
      return;
    }
    if (!managesSkills(context)) {
      throw unavailable(name);
    }
    if (found.enabled === enabled) {
      return;
    }
    const builtIn = found.skill.kind === "built-in";
    await change(builtIn ? "dipper.config.yaml" : skillFile(name), async (before) => ({
      text: builtIn
        ? await presetConfig(context, before, name, enabled)
        : switchedFile(before, name, enabled),
      message: `${enabled ? "Enable" : "Disable"} skill ${name}`,
      result: undefined,
    }));
  });
}
