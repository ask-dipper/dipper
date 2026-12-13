import { callLine, doneLine, fakeSandbox } from "@dipper/core";
import { fauxAssistantMessage, type FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { resultName } from "../command-runtime/result-label.ts";
import { closeAfterTest, sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { calls, testAgent } from "../test/fixtures.ts";
import { rulesFirst } from "../test/rules-first.ts";
import type { AgentEvent, CommandRun } from "../types.ts";

const shared = sharedRepoAndCube();
const SAM = "sam@acme.com";
const SOURCE_CALL = "saved-result";
const query = {
  measures: ["sales.net_revenue"],
  timeDimensions: [{ dimension: "sales.happened_at", dateRange: ["2026-10-01", "2026-10-31"] }],
  filters: [{ member: "sales.sales_channel", operator: "equals", values: ["web"] }],
};
const line = "Weekly return rate, October 2026, paid search and all channels.";
const table = {
  columns: [
    { name: "week", title: "Week", type: "time" },
    { name: "paid", title: "Paid search", type: "number" },
    { name: "all", title: "All channels", type: "number" },
  ],
  rows: [
    { week: "2026-10-05", paid: 0.25, all: 0.12 },
    { week: "2026-10-12", paid: 0.137, all: 0.199997 },
  ],
};
const chart = { type: "line", x: "week", y: ["paid", "all"] };
const cohorts = { selected: "paid", population: "all" };
const saved = { ref: resultName(SOURCE_CALL) };
const stats = {
  label: "Analysis",
  verdict: "There is a difference.",
  strength: { label: "Difference", value: 0.12, p_value: null },
  confidence: { label: "Unclear", value: null, p_value: null },
  method: { name: "Compare means", points: 2, settings: {} },
  warnings: ["Only completed weeks."],
  table: { ...table, truncated: false },
};
const sandbox = fakeSandbox(async (run) => {
  const script = await run.read();
  if (script?.includes("from dipper_data_core.statistics") === true) {
    run.write(doneLine({ printed: "", answer: JSON.stringify(stats) }));
    return;
  }
  run.write(callLine("query.run", query));
  await run.read();
  run.write(callLine("query.run", { ...query, filters: [] }));
  await run.read();
  run.write(doneLine({ printed: "", table }));
});

const show = (source: typeof saved | { table: typeof table & { truncated: boolean } }) =>
  calls(
    "run_command",
    { command: "answer.chart", input: { line, source, chart, cohorts } },
    "chart",
  );

async function start(responses: FauxResponseStep[]) {
  const commands: CommandRun[] = [];
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    sandbox,
    responses: rulesFirst(responses),
    onCommand: (run) => commands.push(run),
  });
  closeAfterTest(async () => agent.close());
  return { agent, commands };
}

it("charts the prior script's rows unchanged in live and reopened chat without another load", async () => {
  const { agent, commands } = await start([
    calls(
      "run_command",
      { command: "code.run", input: { code: "compare the weekly rates" } },
      SOURCE_CALL,
    ),
    fauxAssistantMessage("Paid search and the entire population differ."),
    show(saved),
    fauxAssistantMessage("Here are both groups."),
  ]);
  const { id } = await agent.create(SAM);
  const events: AgentEvent[] = [];
  closeAfterTest(await agent.watch(SAM, id, (event) => events.push(event)));
  await agent.send(SAM, id, {
    text: "Compare weekly return rates for paid search and all channels in October.",
  });
  await agent.idle(SAM, id);
  expect(shared.cube.queries.slice(-2)).toEqual([
    expect.objectContaining({ filters: query.filters }),
    expect.objectContaining({ filters: [] }),
  ]);
  const loads = shared.cube.queries.length;
  const before = commands.length;
  await agent.send(SAM, id, { text: "Show that as a chart." });
  await agent.idle(SAM, id);
  expect(shared.cube.queries.length).toBe(loads);
  expect(commands.slice(before).map(({ command }) => command)).toEqual([
    "command.describe",
    "answer.chart",
  ]);
  const answer = {
    line,
    analysis: { grouping: ["week"] },
    app: {
      layout: { fill: { ...chart, colors: { paid: 1, all: 2 }, strokes: { all: "dashed" } } },
    },
    result: { columns: table.columns, current: { rows: table.rows, truncated: false } },
  };
  await eventually(() => {
    expect(
      events.find((event) => event.type === "tool_end" && event.tool === "answer.chart"),
    ).toMatchObject({ ok: true, answer });
  });
  const history = (await agent.get(SAM, id))?.history;
  expect(
    history?.find((item) => item.type === "tool_result" && item.callId === "chart"),
  ).toMatchObject({ answer });
});

it.each([
  {
    command: "query.run",
    first: calls(
      "query_run",
      {
        ...query,
        sql: `SELECT '2026-10-05' AS week, sales_net_revenue / 4 AS paid, sales_net_revenue AS "all" FROM result`,
      },
      SOURCE_CALL,
    ),
    scope: { dates: { match: "in", periods: [{ first: "2026-10-01", last: "2026-10-31" }] } },
  },
  {
    command: "stats.compare",
    first: calls(
      "run_command",
      {
        command: "stats.compare",
        input: { query, baseline: { ...query, filters: [] }, value: "sales.net_revenue" },
      },
      SOURCE_CALL,
    ),
    scope: {},
  },
])("reuses an earlier $command result", async ({ command, first, scope }) => {
  const { agent, commands } = await start([
    first,
    fauxAssistantMessage("Here is the October analysis."),
    show(saved),
    fauxAssistantMessage("Here is the chart."),
  ]);
  const { id } = await agent.create(SAM);
  await agent.send(SAM, id, { text: "Work out the October comparison." });
  await agent.idle(SAM, id);
  const loads = shared.cube.queries.length;
  await agent.send(SAM, id, { text: "Show that as a chart." });
  await agent.idle(SAM, id);
  expect(shared.cube.queries.length).toBe(loads);
  const original = commands.find((run) => run.command === command)?.envelope;
  expect(original).toMatchObject({ ok: true });
  const rows =
    command === "query.run" ? [{ week: "2026-10-05", paid: 10_300, all: 41_200 }] : table.rows;
  expect(commands.at(-1)?.envelope).toMatchObject({
    ok: true,
    result: { result: { current: { rows, ...scope } } },
  });
});

it("refuses to choose between two successful results with the same short name", async () => {
  const first = "collision-1247";
  const second = "collision-1645";
  expect(resultName(first)).toBe(resultName(second));
  const { agent, commands } = await start([
    calls("query_run", query, first),
    calls("query_run", query, second),
    fauxAssistantMessage("I have both query results."),
    show({ ref: resultName(first) }),
    fauxAssistantMessage("Which result should I use?"),
  ]);
  const { id } = await agent.create(SAM);
  await agent.send(SAM, id, { text: "Run both queries." });
  await agent.idle(SAM, id);
  await agent.send(SAM, id, { text: "Chart that." });
  await agent.idle(SAM, id);
  expect(commands.at(-1)?.envelope).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
});

it("accepts already calculated rows and cannot use a result from another conversation", async () => {
  const { agent, commands } = await start([
    calls("run_command", { command: "code.run", input: { code: "return the rows" } }, SOURCE_CALL),
    fauxAssistantMessage("Done."),
    show(saved),
    show({ table: { ...table, truncated: false } }),
    fauxAssistantMessage("Here is the chart of the provided values."),
  ]);
  const first = await agent.create(SAM);
  await agent.send(SAM, first.id, { text: "Work out the rates." });
  await agent.idle(SAM, first.id);
  const second = await agent.create(SAM);
  await agent.send(SAM, second.id, { text: "Chart these calculated values instead." });
  await agent.idle(SAM, second.id);
  const output = commands.filter(({ command }) => command === "answer.chart");
  expect(output[0]?.envelope).toMatchObject({ ok: false, error: { code: "not_found" } });
  expect(output[1]?.envelope).toMatchObject({
    ok: true,
    result: { result: { current: { rows: table.rows } } },
  });
});
