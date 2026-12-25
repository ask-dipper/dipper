// workspace.validate: the checks `dipper validate` prints, for the app, chat, and a CLI on another
// machine (concept/edit-lifecycle.md). It reads the client repo and the Cube model and changes
// nothing.
import Type from "typebox";
import { defineCommand, type Command, type Commands } from "../command.ts";
import { NOTHING } from "../strict.ts";
import { validateRepo } from "../validate-repo.ts";
import { FOR_AUTHORS } from "./roles.ts";

const Report = Type.Object({
  file: Type.String({ description: "The file's path in the client repo." }),
  problems: Type.Array(Type.String(), { description: "What stops Dipper from using the file." }),
  warnings: Type.Array(Type.String(), { description: "What to fix that Dipper can live with." }),
});

export const workspaceValidate = (commands: Commands): Command =>
  defineCommand({
    name: "workspace.validate",
    description:
      "Checks every file in the client repo that Dipper reads: apps, hubs, the theme, terms, events, MCP servers, context.md, skills, functions, workflows, Home's metrics, and the Cube model's dates and views. Returns how many files it checked, whether all passed, and each file with a problem or a warning. A warning alone passes. Run it when Dipper says a file has problems. Nothing changes.",
    input: NOTHING,
    output: Type.Object({
      ok: Type.Boolean({ description: "Whether no file has a problem." }),
      checked: Type.Integer({ description: "How many files it checked." }),
      files: Type.Array(Report, { description: "The files with a problem or a warning." }),
    }),
    effects: "read",
    ...FOR_AUTHORS,
    run: async (_input, context) => {
      const reports = await validateRepo(context, commands);
      const files = reports
        .map(({ file, problems, warnings = [] }) => ({
          file,
          problems: [...problems],
          warnings: [...warnings],
        }))
        .filter(({ problems, warnings }) => problems.length + warnings.length > 0);
      const ok = files.every(({ problems }) => problems.length === 0);
      return { result: { ok, checked: reports.length, files } };
    },
  });
