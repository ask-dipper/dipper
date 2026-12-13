// Tokenize with the same engine as the grid. Quoted strings, defined names
// and references to other tabs must survive a structural edit verbatim.
import { parentPort, workerData } from "node:worker_threads";
import { Workbook, WorkbookOp, type WorkbookSheet } from "@dipper/contracts";
import {
  deserializeRangeWithSheet,
  generateStringWithSequence,
  LexerTreeBuilder,
  sequenceNodeType,
  serializeRange,
  serializeRangeWithSheet,
} from "@univerjs/engine-formula";
import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../../errors.ts";
import { LineChange } from "./lines.ts";

const job = Type.Object({ book: Workbook, op: WorkbookOp });
const lexer = new LexerTreeBuilder();

function resort(token: string, change: LineChange, source: string) {
  const { range } = deserializeRangeWithSheet(token);
  const first = change.axis === "row" ? "startRow" : "startColumn";
  const last = change.axis === "row" ? "endRow" : "endColumn";
  const [start, end] = change.interval(range[first], range[last], source);
  if (Object.is(start, range[first]) && Object.is(end, range[last])) {
    return token;
  }
  const split = token.lastIndexOf("!") + 1;
  const original = token.slice(split).toUpperCase();
  if (serializeRange(range) !== original) {
    throw new CommandError(
      "invalid_input",
      `Check ${source} before moving ${token}. Use a standard A1 reference.`,
    );
  }
  return token.slice(0, split) + serializeRange({ ...range, [first]: start, [last]: end });
}
interface Action {
  name: string;
  target: string | LineChange;
}
function adjust(token: string, action: Action, local: boolean, source: string) {
  const text = token.trim();
  const { sheetName, unitId, range } = deserializeRangeWithSheet(text);
  if (unitId || (sheetName ? sheetName.toLowerCase() !== action.name.toLowerCase() : !local)) {
    return token;
  }
  if (typeof action.target !== "string") {
    const next = resort(text, action.target, source);
    return token.replace(text, () => next);
  }
  if (!sheetName) {
    return token;
  }
  // Keep the address and its absolute markers exactly as entered.
  const qualified = serializeRangeWithSheet(action.target, range);
  if (deserializeRangeWithSheet(qualified).sheetName !== action.target) {
    throw new CommandError(
      "invalid_input",
      `Choose a different sheet name. The formula in ${source} cannot reference that name.`,
    );
  }
  const name = qualified.slice(0, qualified.lastIndexOf("!") + 1);
  const address = text.slice(text.lastIndexOf("!") + 1);
  return token.replace(text, () => name + address);
}
function rewrite(formula: string, action: Action, local: boolean, source: string) {
  const nodes = lexer.sequenceNodesBuilder(formula);
  if (!nodes || generateStringWithSequence(nodes) !== formula.slice(1)) {
    throw new CommandError(
      "invalid_input",
      `Check the formula in ${source} before reorganizing this sheet.`,
    );
  }
  const result = nodes.map((node) => {
    if (typeof node === "string") {
      return node;
    }
    if (
      node.nodeType === sequenceNodeType.FUNCTION &&
      /^(?:INDIRECT|OFFSET)$/i.test(node.token.trim())
    ) {
      throw new CommandError(
        "invalid_input",
        `Check ${source} first. Its dynamic reference cannot follow this change safely.`,
      );
    }
    if (node.nodeType !== sequenceNodeType.REFERENCE) {
      return node.token;
    }
    return adjust(node.token, action, local, source);
  });
  return `=${result.join("")}`;
}

function changes(sheet: WorkbookSheet, action: Action) {
  return Object.entries(sheet.cells).flatMap(([address, cell]) => {
    if (cell.formula === undefined) {
      return [];
    }
    const formula = rewrite(
      cell.formula,
      action,
      sheet.name === action.name,
      `${sheet.name}!${address}`,
    );
    return formula === cell.formula ? [] : [{ sheetId: sheet.id, address, formula }];
  });
}

function run(raw: unknown) {
  if (!Value.Check(job, raw)) {
    throw new Error("Invalid workbook change");
  }
  const { book, op } = raw;
  const sheet = book.sheets.find((item) => item.id === op.sheetId);
  if (!sheet || (op.op !== "renameSheet" && !("axis" in op))) {
    throw new Error("Invalid sheet change");
  }
  const target = op.op === "renameSheet" ? op.name : new LineChange(op);
  const action = { name: sheet.name, target };
  return book.sheets.flatMap((item) => changes(item, action));
}

try {
  parentPort?.postMessage(run(workerData));
} catch (error) {
  if (!(error instanceof CommandError)) {
    throw error;
  }
  parentPort?.postMessage({ problem: error.message });
}
