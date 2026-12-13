// The same edit can add a tab and then write to it. Resolve IDs in operation order so the
// permission question names the sheet the person will see, even for a new tab.
import { WorkbookOps, type WorkbookCell, type WorkbookOp } from "@dipper/core/browser";
import { Value } from "typebox/value";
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

function countCells(verb: string, count: number): string {
  return count === 0 ? "" : `${verb} ${String(count)} ${count === 1 ? "cell" : "cells"}`;
}

function replacements(name: string, cells: Record<string, WorkbookCell | null>) {
  const entries = Object.entries(cells);
  const lines = entries.slice(0, 5).map(([address, cell]) => {
    const at = `${name}!${address}`;
    return cell === null ? `Clear ${at}.` : `Set ${at} to ${cellWords(cell)}.`;
  });
  if (entries.length > lines.length) {
    const rest = entries.slice(lines.length);
    const cleared = rest.filter(([, cell]) => cell === null).length;
    const totals = [countCells("set", rest.length - cleared), countCells("clear", cleared)];
    lines.push(`On ${name}, also ${totals.filter((item) => item !== "").join(" and ")}.`);
  }
  return lines;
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
  op: Extract<WorkbookOp, { op: "addWarehouse" | "snapshot" | "addOutput" | "addSheet" }>,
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
  return [`Add the sheet ${op.name}.`];
}

function operationWords(op: WorkbookOp, names: Map<string, string>): string[] {
  if ("name" in op && op.op !== "defineRange") {
    return addition(op, names);
  }
  const name = names.get(op.sheetId) ?? op.sheetId;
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

export function editWorkbookWording(
  input: unknown,
  shown?: { readonly title: string | undefined; readonly sheets?: ReadonlyMap<string, string> },
): Wording | undefined {
  const fields = fieldsOf(input);
  const ops = fields.get("ops");
  if (!Value.Check(WorkbookOps, ops)) {
    return undefined;
  }
  const title = shown?.title ?? String(fields.get("app"));
  if (ops.length === 1 && ops[0]?.op === "addWarehouse") {
    return {
      question: `Add ${ops[0].name} to ${title}?`,
      allowing: "Add a read-only warehouse tab. Each person needs access to its data.",
    };
  }
  const names = new Map(shown?.sheets);
  const lines = ops.flatMap((op) => operationWords(op, names)).map((line) => `- ${line}`);
  return {
    question: `Save changes to ${title}?`,
    allowing: `${lines.join("\n")}\n\nProtected changes go to Review. Independent edits save immediately.`,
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
