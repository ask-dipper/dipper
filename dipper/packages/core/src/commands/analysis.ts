// analysis.run: runs an analysis's steps for the person and keeps what they returned
// (concept/analyses.md#running-steps). Its steps are an app's datasets and components, so app.edit
// changes them and dataset.run reads them.
import Type from "typebox";
import { AppId, Name } from "@dipper/contracts";
import { appToRead, FromDraft } from "../apps/drafts/draft.ts";
import { mustEdit, mustMakeAnalyses } from "../apps/permissions.ts";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { runAnalysis } from "../apps/analysis/run.ts";
import { strict } from "../strict.ts";
import { linkOpenedApp } from "../apps/subjects.ts";

function operation(draft: boolean, whole: boolean) {
  if (draft) {
    return whole ? "draft" : "draftStep";
  }
  return whole ? "published" : "step";
}

export const analysisRun = defineCommand({
  role: "developer",
  orWarehouse: true,
  mcp: "developer",
  name: "analysis.run",
  description:
    "Runs an analysis's steps as the person and keeps the rows each returned. In the draft only that person sees them. Without draft it runs the published analysis, and everyone it is shared with sees the new rows, less the columns its steps don't share. With step, runs that dataset after the ones it reads that changed or never ran; without it, runs them all in order. The first step that fails stops the run, and the message names it. Read a step's rows with dataset.run.",
  guidance:
    "Use after you create an analysis or change its steps with app.edit, with draft: true. Leave draft out only to refresh a published one for everyone.",
  example: { app: "refund-check", step: "late_refunds", draft: true },
  input: Type.Object({ app: AppId, step: Type.Optional(Name), draft: FromDraft }, strict),
  output: Type.Object({
    ran: Type.Array(Type.String(), { description: "The steps that ran, in order." }),
  }),
  effects: "write",
  unasked: true,
  run: async ({ app: id, step, draft }, context) => {
    mustMakeAnalyses(context.person);
    const app = await appToRead(context, id, draft);
    if (app.analysis !== true) {
      throw new CommandError("invalid_input", `${app.title} isn't an analysis.`);
    }
    if (draft !== true) {
      mustEdit(app, context.person);
    }
    await linkOpenedApp(context, app, operation(draft === true, step === undefined));
    return { result: { ran: await runAnalysis(context, { app, draft }, step) } };
  },
});
