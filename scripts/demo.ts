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
// Only the final, atomic rename and share removes this setup marker.
const settingUp = "Setting up Acme promotion plan";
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

async function fillPlan(context: Context, revision: number) {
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
}

// acme:reset has already replaced the repo, so app.discard cannot open the old
// workbook. Clear just its orphaned draft, using the version we actually read.
async function clearPlanDraft(context: Context) {
  const store = context.drafts;
  const stored = await store?.get(app);
  if (stored?.draft?.workbook && (await store?.update(app, stored.version, null)) === undefined) {
    throw new Error("The promotion draft changed during reset. Please retry.");
  }
}

async function ensurePlan(context: Context, reset: boolean) {
  const existing = await runCommand("app.get", { app }, context);
  if (!existing.ok) {
    if (existing.error.code !== "not_found") {
      throw new Error(existing.error.message);
    }
    if (reset) {
      await clearPlanDraft(context);
    }
    await command(context, "app.workbook.create", { app, title: settingUp });
  }
  const opened = Value.Parse(
    LiveApp,
    existing.ok ? existing.result : await command(context, "app.get", { app }),
  );
  const ready = opened.workbook?.ranges?.some((range) => range.name === "orders_over_capacity");
  if (opened.title !== settingUp && ready === true) {
    return;
  }
  await finishPlan(context, opened, ready === true);
}

async function finishPlan(context: Context, opened: LiveApp, ready: boolean) {
  const book = opened.workbook;
  if (
    opened.title !== settingUp ||
    opened.owner !== context.person.email ||
    !book ||
    opened.draft
  ) {
    throw new Error(
      "Run pnpm web to inspect the existing promotion-plan app before trying the demo again.",
    );
  }
  if (!ready) {
    const first = book.sheets[0];
    if (book.sheets.length !== 1 || first?.id !== sheetId || Object.keys(first.cells).length > 0) {
      throw new Error("The unfinished promotion plan was edited. Run pnpm web to inspect it.");
    }
    await fillPlan(context, book.revision);
  }
  await command(context, "app.set", { app, title: "Promotion plan", visibility: "workspace" });
}

async function addNote(context: Context, { check, ...note }: (typeof notes)[number]) {
  // Recreate Acme’s history through the normal commands. Dipper computes expiry
  // using today's date when the library opens, just as it does for any other note.
  const at = context.now().getTime() - (check?.daysAgo ?? 0) * 86400000;
  const then = { ...context, now: () => new Date(at) };
  const saved = await runCommand("note.save", note, then);
  if (!saved.ok) {
    if (saved.error.code === "not_found" || saved.error.code === "forbidden") {
      console.warn(`Skipping “${note.title}”: ${note.home} is unavailable.`);
      return;
    }
    throw new Error(saved.error.message);
  }
  const { id, version } = Value.Parse(NoteDetail, saved.result);
  if (check) {
    await command(then, check.command, { id, version, evidence: check.evidence });
  }
}

export async function seedDemo(context: Context, { reset = false } = {}): Promise<void> {
  await ensurePlan(context, reset);
  const library = Value.Parse(NoteList, await command(context, "note.list", {}));
  for (const note of notes) {
    if (library.notes.some((item) => item.home === note.home && item.title === note.title)) {
      continue;
    }
    await addNote(context, note);
  }
}

if (import.meta.main) {
  const config = readConfig();
  const acme = join(homedir(), ".dipper", "acme");
  if (config.repoDir !== join(acme, "repo") || config.dataDir !== acme) {
    throw new Error("The demo only runs on local Acme.");
  }
  await seedDemo(await contextFor(config, "maya@acme.com", { name: "cli" }), {
    reset: process.argv.includes("--reset"),
  });
}
