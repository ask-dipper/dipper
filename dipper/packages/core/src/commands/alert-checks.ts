// What an alert's check finds (concept/alerts.md): a preview on current data, and its past runs.
// Both are the owner's alone, since a check's row holds data the owner's groups may see.
import Type from "typebox";
import { runCheck } from "../alerts/check.ts";
import { alertQueryOf } from "../alerts/from-dataset.ts";
import { checkSql } from "../alerts/settings.ts";
import { AlertQuery, AlertRun, AlertSettings, AlertStart, CheckResult } from "../alerts/schema.ts";
import { InputValues } from "../apps/inputs.ts";
import { AppId, Name } from "@dipper/contracts";
import { defineCommand } from "../command.ts";
import { visibleMeta } from "../cube/request.ts";
import { titleOf } from "../cube/wording.ts";
import { appToRead } from "../apps/drafts/draft.ts";
import { CommandError } from "../errors.ts";
import { alertsOf, owned } from "./alerts.ts";

/** The most runs alert.runs returns. */
const MAX_RUNS = 500;

export const alertPreview = defineCommand({
  name: "alert.preview",
  description:
    "Runs a check on current data, as you, and says whether it would send now, with the row it returned. Give one of your alerts by id, or a query with a preset or sql to try before making one. Nothing is saved or sent.",
  input: Type.Object(
    {
      id: Type.Optional(Type.String({ description: "One of your alerts." })),
      query: Type.Optional(AlertQuery),
      preset: AlertSettings.preset,
      sql: AlertSettings.sql,
    },
    { additionalProperties: false },
  ),
  output: CheckResult,
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async ({ id, query, ...check }, context) => {
    const sql = query === undefined ? undefined : checkSql(query, check);
    if (id === undefined && query !== undefined && sql !== undefined) {
      return runCheck(context, { query, sql });
    }
    const only = query === undefined && check.sql === undefined && check.preset === undefined;
    if (id !== undefined && only) {
      return runCheck(context, await owned(context, id, "run its check"));
    }
    throw new CommandError(
      "invalid_input",
      "Give an alert's id, or a query with a preset or sql, not both.",
    );
  },
});

export const alertRuns = defineCommand({
  name: "alert.runs",
  description:
    "Lists the runs of one of your alerts, newest first: when each ran, what the check found, the row it returned, and whether a message went out. Runs are kept for 90 days.",
  input: Type.Object(
    {
      id: Type.String(),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: MAX_RUNS })),
    },
    { additionalProperties: false },
  ),
  output: Type.Array(AlertRun),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async ({ id, limit = 100 }, context) => {
    await owned(context, id, "read its runs");
    return { result: await alertsOf(context).runs(id, limit) };
  },
});

export const alertFromDataset = defineCommand({
  name: "alert.from_dataset",
  description:
    "Works out the query an alert on one of an app's datasets starts from: the dataset's measures with the input values given, without its grouping, so it returns one number for the period. Dates stay relative, such as the last 7 completed days. Pass the query to alert.preview and alert.create with a check. A derived dataset has none.",
  input: Type.Object(
    { app: AppId, dataset: Name, inputs: Type.Optional(InputValues) },
    { additionalProperties: false },
  ),
  output: AlertStart,
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async ({ app: id, dataset, inputs = {} }, context) => {
    const app = await appToRead(context, id, undefined);
    const query = alertQueryOf(app, dataset, inputs, context.weekStart);
    const meta = await visibleMeta(context);
    const known = new Map(
      meta.cubes.flatMap((cube) => cube.measures).map((measure) => [measure.name, measure]),
    );
    const measures = (query.measures ?? []).map((name) => {
      const measure = known.get(name);
      const format = measure?.format;
      return {
        name,
        title: measure === undefined ? name : titleOf(measure),
        ...(typeof format === "string" ? { format } : {}),
      };
    });
    return { result: { query, measures } };
  },
});
