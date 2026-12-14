// Only pnpm demo adds these examples. Ordinary Acme tests and client stacks stay untouched.
import { homedir } from "node:os";
import { join } from "node:path";
import { contextFor, readConfig, runCommand, type Context } from "@dipper/core";
import {
  NoteDetail,
  NoteList,
  LiveApp,
  WarehousePreview,
  WorkbookSaved,
} from "@dipper/core/browser";
import { Value } from "typebox/value";
import { notes } from "./demo-notes.ts";

const app = "promotion-plan";
const sheetId = "sheet-1";
const source = {
  layout: "flat",
  dataset: {
    measures: ["orders.count"],
    timeDimension: { dimension: "orders.ordered_at" },
    filters: [{ member: "orders.sales_channel", operator: "equals", values: ["web"] }],
  },
  dates: { operator: "in_last", count: 1, unit: "week", completed: true },
};
const heading = { bold: true, fill: "#1f2430", color: "#ffffff" };
const assumption = { format: "0%", fill: "#e3eefb", color: "#1f2430", bold: true };
const cells = {
  A1: { text: "Promotion week", ...heading },
  B1: { text: "Web orders", ...heading },
  C1: { text: "Can the regular team pack every order?", ...heading },
  A2: { text: "Last complete week" },
  B2: { formula: "=Actuals!A2", format: "#,##0" },
  C2: { text: "Check this against Weekly sales → web." },
  A3: { text: "Expected order growth" },
  B3: { value: 0.1, ...assumption },
  C3: { text: "Try 25% here, then review the change." },
  A4: { text: "Spare packing capacity" },
  B4: { value: 0.15, ...assumption },
  C4: { text: "Planning assumption, not measured capacity." },
  A5: { text: "Forecast orders" },
  B5: { formula: "=ROUND(B2*(1+B3),0)", format: "#,##0" },
  A6: { text: "Orders over capacity", bold: true },
  B6: { formula: "=MAX(0,B5-ROUND(B2*(1+B4),0))", format: "#,##0", bold: true },
  C6: { text: "Extra orders the team needs help packing." },
  A7: { text: "Staffing decision", ...heading },
  B7: { formula: '=IF(B6>0,"Book extra help","Within capacity")', ...heading },
};

async function command(context: Context, name: string, input: unknown) {
  const reply = await runCommand(name, input, context);
  if (!reply.ok) {
    throw new Error(`${name}: ${reply.error.message}`);
  }
  return reply.result;
}

async function createPlan(context: Context) {
  await command(context, "app.workbook.create", { app, title: "Promotion plan" });
  const opened = Value.Parse(LiveApp, await command(context, "app.get", { app }));
  const revision = opened.workbook?.revision;
  const preview = Value.Parse(
    WarehousePreview,
    await command(context, "app.workbook.preview", { app, revision, source }),
  );
  const ops = [
    { op: "renameSheet", sheetId, name: "Plan" },
    { op: "addWarehouse", sheetId: "actuals", name: "Actuals", source, preview: preview.preview },
    {
      op: "setSizes",
      sheetId,
      sizes: { columns: { A: 210, B: 170, C: 380 }, rows: { 1: 34, 7: 32 } },
    },
    { op: "setCells", sheetId, cells },
    {
      op: "defineRange",
      sheetId,
      id: "gap",
      name: "orders_over_capacity",
      range: "B6",
      protected: true,
    },
  ];
  const saved = Value.Parse(
    WorkbookSaved,
    await command(context, "app.workbook.edit", { app, revision, ops }),
  );
  if (!saved.draft) {
    throw new Error("Expected a review for the protected staffing estimate.");
  }
  await command(context, "app.publish", { app, version: saved.draft.version });
  await command(context, "app.set", { app, visibility: "workspace" });
}

async function ensurePlan(context: Context) {
  const existing = await runCommand("app.get", { app }, context);
  if (existing.ok) {
    if (
      !Value.Check(LiveApp, existing.result) ||
      existing.result.workbook?.ranges?.some((range) => range.name === "orders_over_capacity") !==
        true
    ) {
      throw new Error(
        "Acme already has a different or unfinished promotion-plan app. Run pnpm web to inspect it before trying the demo again.",
      );
    }
    return;
  }
  if (existing.error.code !== "not_found") {
    throw new Error(existing.error.message);
  }
  await createPlan(context);
}

export async function seedDemo(context: Context): Promise<void> {
  await ensurePlan(context);
  const library = Value.Parse(NoteList, await command(context, "note.list", {}));
  for (const { check, ...note } of notes) {
    if (library.notes.some((item) => item.home === note.home && item.title === note.title)) {
      continue;
    }
    // Recreate Acme’s history through the normal commands. Dipper computes expiry
    // using today's date when the library opens, just as it does for any other note.
    const at = context.now().getTime() - (check?.daysAgo ?? 0) * 86400000;
    const then = { ...context, now: () => new Date(at) };
    const { id, version } = Value.Parse(NoteDetail, await command(then, "note.save", note));
    if (check) {
      await command(then, check.command, { id, version, evidence: check.evidence });
    }
  }
}

if (import.meta.main) {
  const config = readConfig();
  const acme = join(homedir(), ".dipper", "acme");
  if (config.repoDir !== join(acme, "repo") || config.dataDir !== acme) {
    throw new Error("The demo only runs on local Acme.");
  }
  await seedDemo(await contextFor(config, "maya@acme.com", { name: "cli" }));
}
