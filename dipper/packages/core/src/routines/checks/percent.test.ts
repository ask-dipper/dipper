// A preset on a percent measure (concept/alerts.md#the-check): the model holds a fraction, such as
// 0.02, and a person reads 2% in the name, the preview, the message and the alert's page.
import { beforeEach, describe, expect, it } from "bun:test";
import type { Context } from "../../command.ts";
import { memoryWork } from "../../kernel/store.ts";
import { runCommand } from "../../registry.ts";
import { clientRepo } from "../../test/client-repo.ts";
import { salesCube } from "../../test/drafts-repo.ts";
import { answer } from "../../test/result.ts";
import { withRuns } from "../history.ts";
import { RoutineView } from "../schema.ts";
import { memoryRoutines } from "../store.ts";
import { writeMessage } from "./message.ts";
import { presetIn, presetName, presetSql, type Preset } from "./preset.ts";
import { Finding } from "./schema.ts";
import { checkValues } from "./values.ts";

const RATE = "orders.refund_rate";
const query = { measures: [RATE, "orders.count"] };
const preset = { measure: RATE, comparison: "below", threshold: 0.023 } as const;
const schedule = "0 9 * * *";
const fake = salesCube();
let context: Context;

beforeEach(async () => {
  context = {
    ...fake.as("li@acme.com", await clientRepo(false)),
    routines: withRuns(memoryRoutines(), memoryWork()),
  };
  fake.members.set("everyone", [
    { name: RATE, kind: "measure", title: "Refund rate", format: "percent" },
    { name: "orders.count", kind: "measure", title: "Orders" },
  ]);
  const reply = {
    annotation: {
      measures: {
        [RATE]: { type: "number", title: "Refund rate", format: "percent" },
        "orders.count": { type: "number", title: "Orders" },
      },
      dimensions: {},
      timeDimensions: {},
    },
    data: [{ [RATE]: "0.0249", "orders.count": "42" }],
  };
  fake.replies.push(reply, reply);
});

const made = async (threshold: number) =>
  answer(
    RoutineView,
    await runCommand(
      "routine.create",
      { check: { query, preset: { ...preset, threshold } }, schedule },
      context,
    ),
  );

describe("a preset on a percent measure", () => {
  it("compares the fraction, and names the percent", async () => {
    expect(await made(0.023)).toMatchObject({
      name: "Refund rate falls below 2.3%",
      checkInWords: "Refund rate falls below 2.3%",
      check: { sql: presetSql(preset) },
    });
  });

  it("keeps what a fraction of 2 always meant, and says it is 200%", async () => {
    const { check, checkInWords } = await made(2);
    expect(check?.sql).toContain("orders_refund_rate < 2,");
    expect(checkInWords).toBe("Refund rate falls below 200%");
  });

  it("finds a value and a threshold that read alike", async () => {
    const found = answer(Finding, await runCommand("routine.preview", { query, preset }, context));
    expect(found).toMatchObject({ triggered: false, row: { value: 0.0249, threshold: 0.023 } });
    expect(checkValues(found.row, found.columns)).toEqual([
      ["value", "2.5%"],
      ["threshold", "2.3%"],
    ]);
    const { text } = writeMessage(
      {
        kind: "triggered",
        alert: {
          ...{ id: "a1", owner: "li@acme.com", name: "Refunds", note: null, app: null },
          ...{ channel: "inbox", state: "active" },
        },
        asOf: null,
        check: found,
      },
      { timezone: "America/New_York" },
    );
    expect(text).toContain("Value: 2.5%\nThreshold: 2.3%");
  });

  it("offers the measure's format to the form", async () => {
    const app = `id: sales\ntitle: Sales\nowner: li@acme.com\naccess: { visibility: workspace }\ndatasets:\n  totals: { measures: [${query.measures.join(", ")}] }\nlayout: []\n`;
    const repo = { ...context, repoDir: await clientRepo(false, app) };
    const from = { app: "sales", dataset: "totals" };
    expect(await runCommand("routine.from_dataset", from, repo)).toMatchObject({
      ok: true,
      result: {
        measures: [
          { name: RATE, title: "Refund rate", format: "percent" },
          { name: "orders.count", title: "Orders" },
        ],
      },
    });
  });
});

const PERCENTS = [
  { name: "value", title: "value", type: "number" as const, format: "percent" },
  { name: "threshold", title: "threshold", type: "number" as const, format: "percent" },
];

it.each([
  [0.0186, 0.02, "1.9%", "2%"],
  // A value just under its limit never reads as the limit.
  [0.0199, 0.02, "1.99%", "2.00%"],
  // The limit shows as it was typed.
  [0.03, 0.0235, "3.00%", "2.35%"],
  [0.02, 0.02, "2%", "2%"],
  // A limit that SQL worked out isn't written to its last digit.
  [0.03, 0.0312345678, "3%", "3.1%"],
])("writes %p against %p as %s and %s", (value, threshold, first, second) => {
  expect(checkValues({ value, threshold, triggered: true }, PERCENTS)).toEqual([
    ["value", first],
    ["threshold", second],
  ]);
});

it("reads a preset back from its SQL, and nothing from other SQL", () => {
  const targets = ["orders.net_revenue", "targets.net_revenue"];
  const target: Preset = {
    ...{ measure: "orders.net_revenue", comparison: "reaches" },
    threshold: { target: "targets.net_revenue" },
  };
  const small: Preset = { measure: RATE, comparison: "above", threshold: 0.0000001 };
  expect(presetIn(presetSql(target), targets)).toEqual(target);
  expect(presetIn(presetSql(small), [RATE])).toEqual(small);
  expect(presetIn(presetSql(preset), ["orders.count"])).toBeUndefined();
  expect(presetIn(`${presetSql(preset)} WHERE true`, [RATE])).toBeUndefined();
  expect(presetIn("SELECT true AS triggered", [RATE])).toBeUndefined();
  expect(presetName(small, "Refund rate", "percent")).toBe("Refund rate goes above 0.00001%");
  expect(presetName({ ...small, threshold: 0.07 }, "Refund rate", "percent")).toBe(
    "Refund rate goes above 7%",
  );
});
