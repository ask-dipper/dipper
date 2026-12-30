// lineage.refresh.get and lineage.refresh.preview: when a dbt model is due for a build, and what
// another rule for it would change (concept/data-stack.md#refresh-rules).
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { refreshChoices, refreshPreview } from "../lineage/refresh-preview.ts";
import { RefreshChoices, RefreshPreview, RefreshRule } from "../lineage/refresh-schema.ts";
import { FOR_DEVELOPERS } from "./roles.ts";

const Model = Type.String({
  minLength: 1,
  description: "The model, by its name or its node in lineage.get.",
});

export const lineageRefreshGet = defineCommand({
  name: "lineage.refresh.get",
  summary: "Says what makes a dbt model due for a build, and which loads a rule could follow.",
  description:
    "Reads one dbt model's refresh rule from client.yaml, and the loads whose data it reads, with their schedules, time zones and why a rule can't follow one. Without a rule a model is Automatic: built after any load it reads. Which data a model reads, what makes it due, and how old its data may get are three separate things. For developers.",
  guidance:
    "Use before proposing a rule, to get the loads' exact names. Then use lineage.refresh.preview.",
  input: Type.Object({ model: Model }, { additionalProperties: false }),
  output: RefreshChoices,
  effects: "read",
  ...FOR_DEVELOPERS,
  example: { model: "fct_attribution" },
  run: async ({ model }, context) => ({ result: await refreshChoices(context, model) }),
});

export const lineageRefreshPreview = defineCommand({
  name: "lineage.refresh.preview",
  summary:
    "Shows what another refresh rule for a dbt model would change, without changing anything.",
  description:
    "Compares a dbt model's refresh rule with a proposed one across everything after it: which models, cubes, apps, alerts, routines and Home would get new data less often, which would show one load's data at two ages, and what stays as it is, each with the reason and the path. It checks the rule, the stated limits on data age, and the loads it follows. The model still reads all the same tables. It writes nothing, starts nothing, changes no schedule and runs no query. For developers.",
  guidance:
    "Give every blocker and conflict, then the mixed ages, then the gaps. Never say nothing else uses the data: say what the preview can't see. Don't promise a saving in time or cost. When activation.available is false, say it is a preview only and that nothing was saved.",
  input: Type.Object({ model: Model, rule: RefreshRule }, { additionalProperties: false }),
  output: RefreshPreview,
  effects: "read",
  ...FOR_DEVELOPERS,
  example: { model: "fct_attribution", rule: { after: ["touchpoints_load"], maxAgeHours: 30 } },
  run: async ({ model, rule }, context) => ({ result: await refreshPreview(context, model, rule) }),
});
