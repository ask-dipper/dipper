// Verify the trim through the real Dipper commands, the synthetic Shopify API, DuckLake, and Cube.
import { readConfig } from "@dipper/core";
import { git } from "../checks/files.ts";
import { listAt, numberAt, textAt } from "./read.ts";
import { finished } from "./shared.ts";
import { StepFailed, type Kit, type Step } from "./steps.ts";

const SOURCE = "shopify_orders";
const LOAD = "shopify_orders_load";
const CUT = "2026-01-01";

function need(value: string | undefined, what: string): string {
  if (value === undefined) {
    throw new StepFailed(`Dipper did not report ${what}.`);
  }
  return value;
}

function definitions(): string {
  return git(["-C", readConfig().repoDir, "ls-tree", "HEAD", "model", "transform"]);
}

async function seed(kit: Kit): Promise<string> {
  const as = kit.people.developer;
  await kit.ok({
    as,
    command: "source.key.set",
    input: {
      source: SOURCE,
      confirmed: { file: "shopify.json", hosts: ["fixture.myshopify.com"] },
      values: {
        shop_domain: "fixture.myshopify.com",
        access_token: "not-a-real-shopify-key",
      },
    },
  });
  await kit.ok({
    as,
    command: "source.add",
    input: { source: SOURCE, historyStart: "2025-12-31" },
  });
  const backfill = await kit.ok({
    as,
    command: "load.history.start",
    input: { load: LOAD, from: CUT, to: "2026-01-02" },
  });
  const id = need(textAt(backfill, "historyLoad", "id"), "a history load");
  await kit.until("the synthetic Shopify backfill", async () => {
    const reply = await kit.ok({ as, command: "load.history", input: { load: LOAD, id } });
    const history = listAt(reply, "historyLoads")[0];
    const status = textAt(history, "status");
    if (status === "failed" || status === "canceled") {
      throw new StepFailed(`The synthetic history load ${id} is ${status}.`);
    }
    return status === "succeeded" ? true : undefined;
  });
  const started = await kit.ok({ as, command: "load.start", input: { load: "dbt_build" } });
  await finished(
    kit,
    "the baseline reporting build",
    need(textAt(started, "run", "id"), "a build run"),
  );
  return "Loaded a 2025 order updated in 2026 and two 2026 orders through the synthetic Shopify API.";
}

async function counts(kit: Kit, expectedDates: readonly string[]): Promise<string> {
  const found = await kit.until("the expected Cube order counts", async () => {
    const reply = await kit.call({
      as: kit.people.developer,
      command: "query.run",
      input: {
        measures: ["orders.count"],
        timeDimensions: [
          {
            dimension: "orders.order_date",
            granularity: "day",
            dateRange: ["2025-12-31", "2026-01-02"],
          },
        ],
      },
    });
    if (!reply.ok) {
      return undefined;
    }
    const rows = listAt(reply.result, "rows");
    const dates = rows
      .filter((row) => numberAt(row, "orders.count") === 1)
      .map((row) => textAt(row, "orders.order_date.day")?.slice(0, 10))
      .toSorted((a, b) => (a ?? "").localeCompare(b ?? ""));
    return rows.length === expectedDates.length && dates.join(",") === expectedDates.join(",")
      ? dates
      : undefined;
  });
  return `Cube returns exactly one order on ${found.join(", ")}.`;
}

async function reviewAndTrim(kit: Kit): Promise<string> {
  const as = kit.people.developer;
  const input = { load: LOAD, cutoff: CUT };
  const plan = await kit.ok({ as, command: "load.history.trim.preview", input });
  const preview = need(textAt(plan, "run", "id"), "a trim preview");
  const projectCheck = need(textAt(plan, "projectCheck", "id"), "a project check");
  await finished(kit, "the row preview", preview);
  await finished(kit, "the dbt project check", projectCheck);
  const reviewed = await kit.ok({
    as,
    command: "load.history.trim.status",
    input: { run: preview },
  });
  if (
    numberAt(reviewed, "rows", "orders") !== 1 ||
    numberAt(reviewed, "rows", "orders__lines") !== 1
  ) {
    throw new StepFailed("The read-only preview must count one older order and one order line.");
  }
  const applied = await kit.ok({
    as,
    command: "load.history.trim.apply",
    input: { ...input, preview, projectCheck },
  });
  const run = need(textAt(applied, "run", "id"), "a trim run");
  await finished(kit, "the confirmed trim", run);
  await verifyReopenedHistory(kit, run);
  const built = await kit.ok({ as, command: "load.history.trim.rebuild", input: { run } });
  await finished(
    kit,
    "the linked reporting build",
    need(textAt(built, "run", "id"), "a linked build"),
  );
  const status = await kit.ok({ as, command: "load.history.trim.status", input: { run } });
  if (
    textAt(status, "receipt") !== run ||
    textAt(status, "build", "status") !== "succeeded" ||
    numberAt(status, "rows", "orders") !== 1 ||
    numberAt(status, "rows", "orders__lines") !== 1 ||
    textAt(status, "appliedBy") !== as ||
    textAt(status, "appliedAt") === undefined
  ) {
    throw new StepFailed(
      "The trim did not record its request, receipt, row count, and completed build.",
    );
  }
  return "The confirmed cutoff removed one order and its detail. The receipt links to the reporting build.";
}

async function verifyReopenedHistory(kit: Kit, run: string): Promise<void> {
  const history = await kit.ok({
    as: kit.people.developer,
    command: "load.history",
    input: { load: LOAD },
  });
  if (textAt(history, "trimRun", "id") !== run || textAt(history, "retainFrom") !== CUT) {
    throw new StepFailed("Reopening History did not find the applied trim and cutoff.");
  }
}

async function verifySnapshot(kit: Kit): Promise<void> {
  const snapshot = await kit.ok({
    as: kit.people.developer,
    command: "warehouse.query",
    input: {
      sql: "select count(*) as rows_kept, sum(value) as value_kept from lake.raw_trim_fixture.current_snapshot",
    },
  });
  const [row] = listAt(snapshot, "rows");
  if (numberAt(row, "rows_kept") !== 2 || numberAt(row, "value_kept") !== 155) {
    throw new StepFailed("The independent current snapshot did not keep its two fixture rows.");
  }
}

export function historyTrimPath(): Step[] {
  let before = "";
  return [
    { name: "Load synthetic Shopify orders", run: seed },
    {
      name: "Read orders before trimming",
      run: async (kit) => {
        before = definitions();
        await verifySnapshot(kit);
        return counts(kit, ["2025-12-31", CUT, "2026-01-02"]);
      },
    },
    { name: "Preview, confirm, and rebuild the trim", run: reviewAndTrim },
    {
      name: "Verify the reports and model definitions",
      run: async (kit) => {
        if (definitions() !== before) {
          throw new StepFailed("The trim changed the dbt or Cube definition tree.");
        }
        await verifySnapshot(kit);
        return counts(kit, [CUT, "2026-01-02"]);
      },
    },
  ];
}
