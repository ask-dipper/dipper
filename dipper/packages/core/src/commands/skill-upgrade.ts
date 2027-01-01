// Which shared skills still name what an upgrade took away.
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { NOTHING } from "../strict.ts";
import { References, staleReferences } from "./skill-references.ts";
import { FOR_AUTHORS } from "./roles.ts";

export const skillUpgradePreview = defineCommand({
  name: "skill.upgrade.preview",
  description:
    "Names shared skills that use commands, files or settings this version took away, for someone to review. Skills that used to apply by themselves are in workspace.validate instead. Nothing changes.",
  input: NOTHING,
  output: Type.Object({ references: References }),
  effects: "read",
  ...FOR_AUTHORS,
  run: async (_input, context) => ({ result: { references: await staleReferences(context) } }),
});
