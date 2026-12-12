// Storybook-only adapters. No requests leave the browser.
import type { RangeContext } from "./inspector.tsx";
import { display, drivers, type PlanProps, type Driver } from "./plan.ts";
import {
  bounds,
  byCell,
  caption,
  cells,
  dependents,
  monthIndex,
  resolveRef,
  scratch,
  type Area,
  type Page,
} from "./ranges.ts";
export function lockedMessage(
  id: string,
  ctx: Pick<RangeContext, "values"> & { areas: Map<string, Area> },
  plan: PlanProps,
  name: string,
): string {
  const range = ctx.areas.get(id);
  if (range?.locked === true) {
    return `${range.name} is locked. Inspect the range to see why.`;
  }
  const cell = ctx.values.get(id);
  if (cell?.driver && plan.locked(cell.driver)) {
    return "This input is locked in Assumptions.";
  }
  if (cell?.kind === "Connected") {
    return "This value comes from Cube. Refresh the sample actuals to change it.";
  }
  if (cell?.kind === "Calculated") {
    return "This sample formula is fixed. Change its inputs to update the result.";
  }
  if (caption(plan.book, id, name) !== undefined) {
    return "This heading belongs to the sample plan.";
  }
  return "";
}
export function inputProblem(driver: Driver, n: number): string {
  const { min, max } = drivers[driver];
  return !Number.isFinite(n) || n < min || n > max
    ? `Enter a value between ${String(min)} and ${String(max)}.`
    : "";
}
interface Target {
  sheet: string;
  ref: string;
}
type Command = Target &
  ({ name: "sheet.read" | "sheet.dependencies" } | { name: "sheet.set"; value: string });
export interface Reply {
  body: string;
  command?: Command;
  preview?: { before: string; after: string; original: string | number | undefined };
}
function targetFor(input: string, ctx: RangeContext): Target | undefined {
  const address = /\b((?:[a-z]\w*!)?[A-P]\d+(?::[A-P]\d+)?)\b/iu.exec(input)?.[1];
  if (address !== undefined) {
    const target = resolveRef(address, ctx.page, ctx.pages);
    if (!target || bounds(cells(target.id)) !== target.id) {
      return undefined;
    }
    return { sheet: target.page.sheet.name, ref: target.id };
  }
  for (const { sheet } of ctx.pages) {
    const range = sheet.ranges.find((r) =>
      input.toLowerCase().split(/\W+/u).includes(r.name.toLowerCase()),
    );
    if (range) {
      return { sheet: sheet.name, ref: range.ref };
    }
  }
  const month = /\b(jan|feb|mar)(?:uary|ruary|ch)?\b/iu.exec(input)?.[1]?.toLowerCase();
  if (month !== undefined && /growth/iu.test(input)) {
    const col = month === "jan" ? "B" : month === "feb" ? "C" : "D";
    return { sheet: "Assumptions", ref: `${col}2` };
  }
  return { sheet: ctx.sheet.name, ref: bounds(ctx.selected) };
}
function parse(input: string, ctx: RangeContext): Command | undefined {
  const write = /^(?:please )?(?:set|change|update) (.+?) (?:to|=) (.+)$/iu.exec(input);
  if (write) {
    const object = write[1] ?? "";
    const target = targetFor(object, ctx);
    if (
      !target ||
      !/^(?:this|this cell|it|the selection|[a-z]\w*![a-p]\d+|[a-p]\d+|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?) (?:revenue )?growth)$/iu.test(
        object.trim(),
      )
    ) {
      return undefined;
    }
    return { ...target, name: "sheet.set", value: write[2]?.trim() ?? "" };
  }
  const target = targetFor(input, ctx);
  if (!target) {
    return undefined;
  }
  if (/uses?|depends?|affected|impact|linked|feeds?|break/iu.test(input)) {
    return { ...target, name: "sheet.dependencies" };
  }
  if (/explain|show|read|what|why|how|where|formula|calculate|value/iu.test(input)) {
    return { ...target, name: "sheet.read" };
  }
  return undefined;
}
function describe(page: Page, id: string, ctx: RangeContext, plan: PlanProps): string {
  const cell = page.values.get(id);
  const text =
    cell?.text ?? caption(plan.book, id, page.sheet.name) ?? scratch(id, page, ctx.pages);
  const raw = cell?.formula ?? page.sheet.notes[id] ?? "";
  const formula = raw.startsWith("=") ? `  ${raw}` : "";
  return `${id} · ${text || "Empty"}${formula}`;
}
function read(command: Command, page: Page, ctx: RangeContext, plan: PlanProps): Reply {
  const ids = cells(command.ref);
  const id = ids[0] ?? "";
  if (command.name === "sheet.dependencies") {
    const areas = byCell(page.sheet.ranges);
    const apps = new Set(ids.flatMap((key) => areas.get(key)?.users ?? []));
    const deps = new Set(ids.flatMap((key) => dependents(key, page, ctx.pages)));
    const appsText = apps.size ? `Linked to ${[...apps].join(" and ")}.` : "No linked apps.";
    const cellsText = deps.size
      ? `Used in ${[...deps].join(", ")}.`
      : "No other cells reference this directly.";
    return { command, body: `${appsText} ${cellsText}` };
  }
  const rows = ids.slice(0, 8).map((key) => describe(page, key, ctx, plan));
  if (ids.length > 8) {
    rows.push(`Showing 8 of ${String(ids.length)} cells.`);
  }
  const detail = page.values.get(id)?.detail;
  if (ids.length === 1 && detail !== undefined) {
    rows.push(detail);
  }
  return { command, body: rows.join("\n") };
}
function execute(command: Command, ctx: RangeContext, plan: PlanProps, apply: boolean): Reply {
  const page = ctx.pages.find((p) => p.sheet.name === command.sheet);
  if (!page) {
    return { body: "That worksheet no longer exists." };
  }
  if (command.name !== "sheet.set") {
    return read(command, page, ctx, plan);
  }
  const id = command.ref;
  if (cells(id).length !== 1) {
    return { body: "Select one cell to change in this demo." };
  }
  const blocked = lockedMessage(
    id,
    { values: page.values, areas: byCell(page.sheet.ranges) },
    plan,
    page.sheet.name,
  );
  if (blocked) {
    return { command, body: blocked };
  }
  const cell = page.values.get(id);
  const before = cell?.text ?? page.sheet.notes[id] ?? "Empty";
  const driver = cell?.driver;
  const number = Number(command.value.replaceAll(/[$,%]/gu, ""));
  if (driver) {
    const issue = inputProblem(driver, number);
    if (issue || !/^-?\$?\d[\d,]*(?:\.\d+)?%?$/u.test(command.value)) {
      return { command, body: issue || "Enter a number." };
    }
  }
  const after = driver ? display(driver, number) : command.value;
  if (!apply) {
    return {
      command,
      body: "Review this change before applying it.",
      preview: { before, after, original: cell?.value ?? page.sheet.notes[id] },
    };
  }
  if (driver) {
    plan.change(monthIndex(command.sheet, id), driver, number);
  } else {
    ctx.save({ ...page.sheet, notes: { ...page.sheet.notes, [id]: command.value } });
  }
  ctx.pick(`${command.sheet}!${id}`);
  return { command, body: `Updated ${command.sheet}!${id} to ${after}. Use Undo to revert.` };
}
export function respond(input: string, ctx: RangeContext, plan: PlanProps): Reply {
  const command = parse(input, ctx);
  return command
    ? execute(command, ctx, plan, false)
    : {
        body: "This local demo can explain cells, trace dependencies or edit one cell. Try “Explain gross_profit” or “Set January growth to 8%”.",
      };
}
export function confirmEdit(reply: Reply, ctx: RangeContext, plan: PlanProps): Reply {
  if (!reply.preview || reply.command?.name !== "sheet.set") {
    return { body: "No pending change." };
  }
  const next = execute(reply.command, ctx, plan, false);
  if (!next.preview) {
    return next;
  }
  if (next.preview.original !== reply.preview.original) {
    return { body: "The cell changed since this preview. Ask again to review its new value." };
  }
  return execute(reply.command, ctx, plan, true);
}
