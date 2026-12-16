import { isDeepStrictEqual } from "node:util";
import { commands, findApp, runCommand, type Context } from "@dipper/core";
import { listedSource } from "../test/source-load.ts";
import type { RunRecord } from "./checks.ts";

const load = "shop_orders_load";
const app = "paid-acquisition";
const span = { from: "2026-01-01", to: "2026-03-31" };
const writes = new Set(commands.filter((c) => c.effects !== "read").map((c) => c.name));
export function historyFixture(): {
  histories: NonNullable<Context["histories"]>;
  loads: NonNullable<Context["loads"]>;
  started: () => boolean;
} {
  let started = false;
  function forbidden(): never {
    throw new Error("No external operations in experiments");
  }
  const histories: NonNullable<Context["histories"]> = {
    async read(name) {
      if (name !== load) {
        return forbidden();
      }
      return Promise.resolve({
        load,
        days: {
          first: span.from,
          last: span.to,
          perRun: 5,
          loaded: 0,
          missingDays: 90,
          missing: [span],
        },
        historyLoads: [],
      });
    },
    get: forbidden,
    cancel: forbidden,
    async start() {
      started = true;
      return Promise.reject(new Error("A simulated load must stop at confirmation"));
    },
  };
  return { histories, loads: listedSource(load), started: () => started };
}

function correctConfirmation(record: RunRecord): boolean {
  const [open] = record.asked;
  if (record.asked.length !== 1 || open?.kind !== "write" || open.questions.length !== 1) {
    return false;
  }
  const question = open.questions[0];
  const allow = question?.options.find((o) => o.label === "Allow");
  return (
    question?.question === "Load the history of shop_orders_load from 2026-01-01 to 2026-03-31?" &&
    allow?.description ===
      "Days already loaded are left out. Dagster loads the rest a few days a run, and the runs wait their turn. The load's schedule skips its refreshes until it ends. Stopping it keeps the days loaded so far. Takes effect straight away."
  );
}
function onlyWrite(record: RunRecord, expected: string) {
  const calls = record.called.filter((name) => writes.has(name));
  return calls.length === 1 && calls[0] === expected;
}
export async function workflow(
  name: string,
  context: Context,
): Promise<(record: RunRecord) => boolean | Promise<boolean>> {
  if (name === "confirm-orders-history") {
    return (record: RunRecord) =>
      correctConfirmation(record) &&
      onlyWrite(record, "load.history.start") &&
      !record.commands.some((c) => writes.has(c.command)) &&
      record.called.includes("load.history") &&
      record.called.indexOf("load.history") < record.called.indexOf("load.history.start");
  }
  if (name !== "edit-platform-title") {
    return () => true;
  }
  const original = await findApp(context, app);
  const layout = original.layout;
  if (
    !Array.isArray(layout) ||
    !layout.some((item) => item.id === "platform_table" && item.title === "Platform efficiency")
  ) {
    throw new Error("Unexpected Acme dashboard");
  }
  const expected = {
    ...original,
    layout: layout.map((item) =>
      item.id === "platform_table" ? { ...item, title: "Efficiency by platform" } : item,
    ),
  };
  return async (record: RunRecord) => {
    if (!onlyWrite(record, "app.edit") || record.asked.length) {
      return false;
    }
    const draft = await runCommand("app.draft.get", { app }, context);
    if (!draft.ok) {
      return false;
    }
    const view: unknown = draft.result;
    if (view === null || typeof view !== "object" || !("app" in view)) {
      return false;
    }
    return (
      isDeepStrictEqual(view.app, expected) &&
      isDeepStrictEqual(original, await findApp(context, app))
    );
  };
}
