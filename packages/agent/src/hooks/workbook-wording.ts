// The same edit can add a tab and then write to it. Resolve IDs in operation order so the
// permission question names the sheet the person will see, even for a new tab.
import {
  addressOf,
  WorkbookOps,
  type Workbook,
  type WorkbookCell,
  type WorkbookOp,
} from "@dipper/core/browser";
import { Value } from "typebox/value";
import { compactEdit, cellSummary } from "./workbook-impact.ts";
import type { Question } from "../browser.ts";
import { fieldsOf } from "../conversations/write-input.ts";
import type { Worded, Wording } from "./approval.ts";

export const createWorkbookWording: Worded = (input) => ({
  question: `Create the spreadsheet ${String(fieldsOf(input).get("title"))}?`,
  allowing: "Start with one blank sheet. Only you and admins can see it until you share it.",
});

function cellWords(cell: WorkbookCell) {
  const { formula, text, value, ...style } = cell;
  const content =
    text === undefined ? String(formula ?? value ?? "a blank cell") : JSON.stringify(text);
  const formats = Object.entries(style).map(([key, choice]) => {
    if (typeof choice === "boolean") {
      return choice ? key : `no ${key}`;
    }
    return `${key} ${String(choice)}`;
  });
  const sample = content.length > 150 ? `${content.slice(0, 150)}…` : content;
  return formats.length === 0 ? sample : `${sample} (${formats.join(", ")})`;
}

function replacements(name: string, cells: Record<string, WorkbookCell | null>) {
  const entries = Object.entries(cells);
  return entries.map(([address, cell]) => {
    const at = `${name}!${address}`;
    return cell === null ? `Clear ${at}.` : `Set ${at} to ${cellWords(cell)}.`;
  });
}

export function warehouseRequests(input: unknown): Question["warehouse"] {
  const fields = fieldsOf(input);
  const app = fields.get("app"),
    revision = fields.get("revision"),
    ops = fields.get("ops");
  if (typeof app !== "string" || typeof revision !== "number" || !Value.Check(WorkbookOps, ops)) {
    return undefined;
  }
  const requests = ops.flatMap((op) =>
    op.op === "addWarehouse" ? [{ app, revision, source: op.source, preview: op.preview }] : [],
  );
  return requests.length ? requests : undefined;
}

function addition(
  op: Extract<
    WorkbookOp,
    { op: "addWarehouse" | "snapshot" | "addOutput" | "addSheet" | "importCsv" }
  >,
  names: Map<string, string>,
) {
  if (op.op === "addWarehouse") {
    names.set(op.sheetId, op.name);
    return [
      `Add ${op.name} as a read-only warehouse tab with ${op.source.dataset.measures?.join(", ") ?? "these metrics"}.`,
    ];
  }
  if (op.op === "snapshot") {
    names.set(op.id, op.name);
    return [
      `Copy ${names.get(op.sheetId) ?? op.sheetId} into ${op.name} as ordinary editable cells. The copy won’t refresh.`,
    ];
  }

  if (op.op === "addOutput") {
    names.set(op.sheetId, op.name);
    return [`Add ${op.name} linked to ${op.source.app} / ${op.source.id}.`];
  }
  names.set(op.sheetId, op.name);
  return op.op === "importCsv"
    ? [`Add ${op.name} from a CSV as ordinary editable cells.`]
    : [`Add the sheet ${op.name}.`];
}

function lineWords(op: Extract<WorkbookOp, { axis: "row" | "column" }>, name: string) {
  const at = (n: number) => (op.axis === "row" ? String(n) : addressOf(0, n - 1).slice(0, -1));
  const selection =
    op.count === 1
      ? `${op.axis} ${at(op.start)}`
      : `${op.axis}s ${at(op.start)}–${at(op.start + op.count - 1)}`;
  if (op.op === "moveLines") {
    return [`Move ${selection} to ${op.axis} ${at(op.to)} on ${name}.`];
  }
  if (op.op === "insertLines") {
    return [`Insert blank ${selection} on ${name}.`];
  }
  return [`Delete ${selection} on ${name}, including all their cells.`];
}

function tabWords(
  op: Extract<
    WorkbookOp,
    { op: "renameSheet" | "deleteSheet" | "moveSheet" | "lockSheet" | "duplicateSheet" }
  >,
  names: Map<string, string>,
) {
  const name = names.get(op.sheetId) ?? op.sheetId;
  switch (op.op) {
    case "renameSheet":
      names.set(op.sheetId, op.name);
      return [`Rename ${name} to ${op.name} and update formula references.`];
    case "deleteSheet":
      names.delete(op.sheetId);
      return [`Delete the sheet ${op.name} and all its cells from this workbook.`];
    case "moveSheet":
      return [`Move ${name} to position ${String(op.position)}.`];
    case "duplicateSheet":
      names.set(op.id, op.name);
      return [`Duplicate ${name} as ${op.name}. Named ranges stay on the original.`];
    case "lockSheet":
      return [`${op.locked ? "Lock" : "Unlock"} ${name}. Any editor can unlock this sheet.`];
  }
}
function operationWords(op: WorkbookOp, names: Map<string, string>): string[] {
  if (
    op.op === "renameSheet" ||
    op.op === "deleteSheet" ||
    op.op === "duplicateSheet" ||
    op.op === "moveSheet" ||
    op.op === "lockSheet"
  ) {
    return tabWords(op, names);
  }
  if ("name" in op && op.op !== "defineRange") {
    return addition(op, names);
  }
  return contentWords(op, names);
}
function contentWords(
  op: Extract<
    WorkbookOp,
    | { op: "defineRange" | "removeRange" | "setSizes" | "removeSheet" | "setCells" }
    | { axis: string }
  >,
  names: Map<string, string>,
): string[] {
  const name = names.get(op.sheetId) ?? op.sheetId;
  if ("axis" in op) {
    return lineWords(op, name);
  }
  if (op.op === "defineRange") {
    const ending = op.protected ? " and protect it." : " without protection.";
    return [`Name ${name}!${op.range} ${op.name}${ending}`];
  }
  if (op.op === "removeRange") {
    return [`Remove the name ${op.id} on ${name}.`];
  }
  if (op.op === "removeSheet") {
    names.delete(op.sheetId);
    return [`Remove the empty sheet ${name}.`];
  }
  if (op.op === "setSizes") {
    const verb = op.sizes === null ? "Reset" : "Replace";
    return [`${verb} row heights and column widths on ${name}.`];
  }
  return replacements(name, op.cells);
}

function compactActions(ops: WorkbookOp[], names: Map<string, string>) {
  const actions: string[] = [];
  const ranges = new Map<string, number>();
  const sizes = new Set<string>();
  for (const op of ops) {
    if (op.op === "defineRange") {
      const key = op.protected ? "protected range" : "named range";
      ranges.set(key, (ranges.get(key) ?? 0) + 1);
    } else if (op.op === "setSizes" && op.sizes !== null) {
      sizes.add(names.get(op.sheetId) ?? op.sheetId);
    } else {
      actions.push(...operationWords(op, names));
    }
  }
  return [...actions, ...formatActions(sizes, ranges)];
}

function formatActions(sizes: Set<string>, ranges: Map<string, number>) {
  const actions: string[] = [];
  if (sizes.size) {
    actions.push(`Resize rows or columns on ${[...sizes].join(", ")}.`);
  }
  for (const [key, n] of ranges) {
    actions.push(`Define ${String(n)} ${key}${n === 1 ? "" : "s"}.`);
  }
  return actions;
}

function editQuestion(purpose: unknown, title: string) {
  const verb = typeof purpose === "string" ? purpose.trim().replace(/[.!?]+$/u, "") : "";
  return verb ? `${verb} in ${title}?` : `Save changes to ${title}?`;
}

export function workbookSummary(
  ops: WorkbookOp[],
  names: Map<string, string>,
  book?: Workbook,
): string {
  const changes = ops.filter((op) => op.op !== "setCells");
  const actions =
    changes.length <= 2
      ? changes.flatMap((op) => operationWords(op, names))
      : compactActions(changes, names);
  return [...actions, ...cellSummary(ops, names, book)].join(" ");
}

export function editWorkbookWording(
  input: unknown,
  shown: {
    readonly summary?: string | undefined;
    readonly title: string | undefined;
    readonly sheets?: ReadonlyMap<string, string>;
  } = { title: undefined },
): Wording | undefined {
  const fields = fieldsOf(input);
  const ops = fields.get("ops");
  if (!Value.Check(WorkbookOps, ops)) {
    return undefined;
  }
  const title = shown.title ?? String(fields.get("app"));
  if (ops.length === 1 && ops[0]?.op === "addWarehouse") {
    return {
      question: `Add ${ops[0].name} to ${title}?`,
      allowing: "Add a read-only warehouse tab. Each person needs access to its data.",
    };
  }
  const names = new Map(shown.sheets);
  const purpose = fields.get("purpose");
  if (compactEdit(ops, purpose)) {
    return {
      question: editQuestion(purpose, title),
      allowing: shown.summary ?? workbookSummary(ops, names),
    };
  }
  const lines = ops.flatMap((op) => operationWords(op, names));
  return {
    question: `Save changes to ${title}?`,
    allowing: `${lines.join(" ")} Protected changes go to Review. Independent edits save immediately.`,
  };
}

export function refreshWorkbookWording(
  input: unknown,
  shown?: { readonly title: string | undefined; readonly sheets?: ReadonlyMap<string, string> },
): Wording {
  const fields = fieldsOf(input);
  const sheet = String(fields.get("sheetId"));
  const name = shown?.sheets?.get(sheet) ?? sheet;
  const title = shown?.title ?? String(fields.get("app"));
  if (fields.has("confirm")) {
    return {
      question: `Apply the reviewed refresh to ${name} in ${title}?`,
      allowing:
        "Apply the changed rows or periods. Missing values will return #N/A in the affected references.",
    };
  }
  return {
    question: `Refresh ${name} in ${title}?`,
    allowing:
      "Update warehouse data and recalculate formulas. You’ll review any change to the rows or periods used by formulas first.",
  };
}
