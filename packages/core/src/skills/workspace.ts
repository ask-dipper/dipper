import { parseDocument, stringify } from "yaml";
import { withRepoChange } from "../change-repo.ts";
import type { Context } from "../command.ts";
import { checkPublication } from "./publication.ts";
import { CommandError } from "../errors.ts";
import { changeLibrary } from "../library/db.ts";
import { changeHomes } from "../notes/lifecycle.ts";
import { MARKDOWN_PARTS } from "../parse.ts";
import { skillFile } from "./file.ts";
import { MAX_SKILLS, readSkills } from "./repo.ts";
import { inspectSkill, selectedSkill, unavailable } from "./inspect.ts";
import { personalSkills } from "./personal.ts";
import { checkedMethod, changePersonalMethod, revisePersonal } from "./personal-writes.ts";
import { switchedOff } from "./switch.ts";
import type { EditSkill, SwitchSkill, SkillDetail, ReviewSkill } from "./personal-schema.ts";

function publication(s: SkillDetail) {
  const yaml = stringify({
    name: s.name,
    dipperTitle: s.title,
    description: s.description,
    ...(s.inputs.length > 0 ? { inputs: s.inputs } : {}),
  });
  return `---\n${yaml}---\n\n${s.instructions}\n`;
}

export async function reviewSkill(ctx: Context, input: ReviewSkill): Promise<{ id: string }> {
  return withRepoChange(ctx, async (change) => {
    const s = await selectedSkill(ctx, input);
    if (!s.canReview || !s.enabled) {
      throw unavailable();
    }
    const { id, name } = s;
    if (input.decision === "Decline") {
      revisePersonal(ctx, input, { pending: false }, true);
      return { id };
    }
    const text = publication(s);
    await change(skillFile(name), async (before) => {
      if (before !== undefined) {
        throw new CommandError("conflict", "A workspace skill already uses that name.");
      }
      await checkPublication(ctx, name, text, true, true);
      return { text, message: `Approve workspace skill ${name}`, result: undefined };
    });
    // An approved skill lives in the repository. Its identity and attached notes stay in place.
    changeLibrary(ctx, (db) => {
      personalSkills.remove(db, id);
    });
    changeHomes(ctx, [id]);
    return { id };
  });
}

function updateFile(before: string | undefined, input: EditSkill | SwitchSkill) {
  const parts = before === undefined ? null : MARKDOWN_PARTS.exec(before);
  if (!parts) {
    throw unavailable();
  }
  const doc = parseDocument(parts[1] ?? "");
  let steps = parts[2] ?? "";
  if ("enabled" in input) {
    doc.set("dipperEnabled", input.enabled);
  } else {
    const method = checkedMethod(input);
    doc.set("dipperTitle", method.title);
    doc.set("description", method.description);
    steps = `\n${method.instructions}\n`;
  }
  return `---\n${doc.toString()}---\n${steps}`;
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
  return doc.toString();
}

function permissions(s: SkillDetail, input: EditSkill | SwitchSkill) {
  if (!("enabled" in input)) {
    return s.canEdit;
  }
  return s.canSwitch && input.enabled !== s.enabled;
}
export async function updateSkill(
  ctx: Context,
  input: EditSkill | SwitchSkill,
): Promise<SkillDetail> {
  return withRepoChange(ctx, async (change) => {
    const s = await selectedSkill(ctx, input);
    if (!permissions(s, input)) {
      throw unavailable();
    }
    if (s.kind === "personal") {
      if ("enabled" in input) {
        revisePersonal(ctx, input, { enabled: input.enabled, pending: false });
      } else {
        changePersonalMethod(ctx, input);
      }
    } else if (s.kind === "built-in" && "enabled" in input) {
      await change("dipper.config.yaml", async (before) => ({
        text: await presetConfig(ctx, before, s.name, input.enabled),
        message: `${input.enabled ? "Enable" : "Disable"} preset ${s.name}`,
        result: undefined,
      }));
    } else {
      await change(skillFile(s.name), async (before) => {
        const text = updateFile(before, input);
        await checkPublication(ctx, s.name, text, false);
        return { text, message: `Update skill ${s.name}`, result: undefined };
      });
      changeHomes(ctx, [s.id]);
    }
    return inspectSkill(ctx, s.id);
  });
}
