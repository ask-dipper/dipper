// Convert older automatic instructions to titled Markdown. The database update imports legacy definitions.
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { CommandError } from "../errors.ts";
import { applyRepoChanges } from "../repo/change.ts";
import { withWriteLock } from "../repo/lock.ts";
import type { UpgradePlan } from "../repo/upgrade-plan.ts";
import { planSkillUpgrade } from "../skills/upgrade.ts";
import { NOTHING, strict } from "../strict.ts";
import { References, staleReferences } from "./context-references.ts";
import { FOR_AUTHORS } from "./roles.ts";

async function planUpgrade(repoDir: string): Promise<UpgradePlan & { readonly revision: string }> {
  const { files, changes, problems } = await planSkillUpgrade(repoDir);
  return {
    files,
    changes,
    problems,
    revision: hashOf(JSON.stringify(changes.map(({ file, before, text }) => [file, before, text]))),
  };
}

const Revision = Type.String({
  minLength: 1,
  description: "Which files the preview read, from context.upgrade.preview.",
});

export const contextUpgradePreview = defineCommand({
  name: "context.upgrade.preview",
  description:
    "Lists what context.upgrade would convert in the client repo: each automatic skill without a type and title. Names files that can't be converted and why, and never what they say. Look at each title it derived from a name afterwards. Also names shared skills and workspace routines that use something this version changed, for someone to review. Nothing changes.",
  input: NOTHING,
  output: Type.Object({
    revision: Revision,
    files: Type.Array(
      Type.Object({
        kind: Type.Literal("instruction"),
        from: Type.String({ description: "The file it is in now." }),
        to: Type.String({ description: "The file it will be in." }),
        derivedTitle: Type.Boolean({
          description: "Whether Dipper makes its title from its name, so someone should check it.",
        }),
      }),
    ),
    problems: Type.Array(Type.Object({ file: Type.String(), problem: Type.String() }), {
      description: "What to fix first. While there is one, context.upgrade changes nothing.",
    }),
    references: References,
  }),
  effects: "read",
  ...FOR_AUTHORS,
  run: async (_input, context) => {
    const [{ revision, files, problems }, references] = await Promise.all([
      planUpgrade(context.repoDir),
      staleReferences(context),
    ]);
    return { result: { revision, files: [...files], problems: [...problems], references } };
  },
});

export const contextUpgrade = defineCommand({
  name: "context.upgrade",
  description:
    "Converts the client repo's automatic skills to Markdown documents, exactly as context.upgrade.preview listed them, in one commit as the person. The steps keep their words. Run it once after upgrading Dipper: until then, an edit an old automatic skill covers waits. Running it again changes nothing.",
  input: Type.Object({ revision: Revision }, strict),
  output: Type.Object({
    converted: Type.Integer({ description: "How many automatic skills it converted." }),
  }),
  effects: "write",
  ...FOR_AUTHORS,
  // Only where a person sees the preview and allows it: the CLI and Dipper's own chat.
  mcp: false,
  run: async ({ revision }, context) => ({
    result: await withWriteLock(
      context.repoDir,
      async ({ gitRoot }) => {
        const plan = await planUpgrade(context.repoDir);
        const [first] = plan.problems;
        if (first !== undefined) {
          throw new CommandError(
            "invalid_file",
            `Nothing was converted. ${first.file}: ${first.problem} See every problem with context.upgrade.preview.`,
          );
        }
        if (plan.changes.length === 0) {
          return { converted: 0 };
        }
        if (plan.revision !== revision) {
          throw new CommandError(
            "conflict",
            "The files changed since you looked, so nothing was converted. Run context.upgrade.preview again.",
          );
        }
        await applyRepoChanges(
          context,
          plan.changes,
          "Convert automatic skills to documents",
          gitRoot,
          false,
        );
        return { converted: plan.files.length };
      },
      { signal: context.signal },
    ),
  }),
});
