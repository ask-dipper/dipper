// lineage.refresh.*: when a dbt model is due for a build, what another rule for it would change,
// saving that rule, and where every rule stands (concept/data-stack.md#refresh-rules).
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { applyRefreshRule } from "../lineage/refresh-apply.ts";
import { refreshChoices, refreshPreview, refreshStandings } from "../lineage/refresh-preview.ts";
import {
  RefreshApplied,
  RefreshChoices,
  RefreshPreview,
  RefreshRule,
  RefreshStandings,
} from "../lineage/refresh-schema.ts";
import { NOTHING } from "../strict.ts";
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
    "Give every blocker and conflict, then the mixed ages, then the gaps. Never say nothing else uses the data: say what the preview can't see. Don't promise a saving in time or cost. When activation.available is false, say why and that nothing can be saved yet. Otherwise save the same rule with this version using lineage.refresh.apply, once the person agrees.",
  input: Type.Object({ model: Model, rule: RefreshRule }, { additionalProperties: false }),
  output: RefreshPreview,
  effects: "read",
  ...FOR_DEVELOPERS,
  example: { model: "fct_attribution", rule: { after: ["touchpoints_load"], maxAgeHours: 30 } },
  run: async ({ model, rule }, context) => ({ result: await refreshPreview(context, model, rule) }),
});

export const lineageRefreshApply = defineCommand({
  name: "lineage.refresh.apply",
  summary:
    "Saves the refresh rule a person reviewed for one dbt model, or returns it to Automatic.",
  description:
    "Saves exactly the rule lineage.refresh.preview showed, at its version: one commit to client.yaml, one reload, and a check that the running stack holds the model to it. It is refused when anything the preview rests on changed, or when this stack can't hold the model safely, and client.yaml goes back as it was if the stack doesn't take it. It starts no build, and changes no SQL, no schedule and no other model. An empty rule returns the model to Automatic: what it missed while it waited is built in the next project run. For developers.",
  guidance:
    "Show the preview first, with its blockers, conflicts and mixed ages, and ask for confirmation. Then say what makes the model due now and when it may next be. If it was put back, say so and give the reason.",
  input: Type.Object(
    { model: Model, rule: RefreshRule, version: RefreshPreview.properties.version },
    { additionalProperties: false },
  ),
  output: RefreshApplied,
  effects: "write",
  ...FOR_DEVELOPERS,
  example: { model: "fct_attribution", rule: { after: ["touchpoints_load"] }, version: "3f2a" },
  run: async (input, context) => ({ result: await applyRefreshRule(context, input) }),
});

export const lineageRefreshList = defineCommand({
  name: "lineage.refresh.list",
  summary: "Lists the dbt models with a refresh rule of their own and what needs someone.",
  description:
    "For each model client.yaml gives a refresh rule: whether it waits, was built, failed or was stopped, the loads it still waits for, how old the data it holds is, and any problem, such as data past its stated limit, a load it follows that failed, is off or is gone, or a rule the running stack doesn't apply. A waiting model isn't up to date. Models without a rule are Automatic and aren't listed. For developers.",
  guidance:
    "Use when asked why a table is old or hasn't been rebuilt. Name each problem and what fixes it. When coverage is unknown, say so and never guess an age.",
  input: NOTHING,
  output: RefreshStandings,
  effects: "read",
  ...FOR_DEVELOPERS,
  run: async (_input, context) => ({ result: await refreshStandings(context) }),
});
