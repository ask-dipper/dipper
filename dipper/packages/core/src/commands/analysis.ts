// analysis.run: runs an analysis's steps for the person and keeps what they returned
// (concept/analyses.md#running-steps). Its steps are an app's datasets and components, so app.edit
// changes them and dataset.run reads them.
import Type from "typebox";
import { AppId, Name } from "@dipper/contracts";
import { appToRead, FromDraft } from "../apps/drafts/draft.ts";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { runAnalysis } from "../apps/analysis/run.ts";
import { strict } from "../strict.ts";
import { FOR_DEVELOPERS } from "./roles.ts";

export const analysisRun = defineCommand({
  ...FOR_DEVELOPERS,
  name: "analysis.run",
  description:
    "Runs an analysis's steps as the person and keeps the rows each returned, which only that person sees. With step, runs that dataset after the ones it reads that changed or never ran; without it, runs them all in order. The first step that fails stops the run, and the message names it. Read a step's rows with dataset.run.",
  guidance:
    "Use after you create an analysis or change its steps with app.edit, with draft: true for one that isn't published.",
  example: { app: "refund-check", step: "late_refunds", draft: true },
  input: Type.Object({ app: AppId, step: Type.Optional(Name), draft: FromDraft }, strict),
  output: Type.Object({
    ran: Type.Array(Type.String(), { description: "The steps that ran, in order." }),
  }),
  effects: "write",
  unasked: true,
  run: async ({ app: id, step, draft }, context) => {
    const app = await appToRead(context, id, draft);
    if (app.analysis !== true) {
      throw new CommandError("invalid_input", `${app.title} isn't an analysis.`);
    }
    return { result: { ran: await runAnalysis(context, { app, draft }, step) } };
  },
});
