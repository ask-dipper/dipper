import Type from "typebox";
import { Compile } from "typebox/compile";
import { nativeBinding } from "../../native/file.ts";
import type { Reference } from "./calculate.ts";

const binding = Compile(
  Type.Object({
    traceWorkbook: Type.Function([Type.Unknown(), Type.Unknown(), Type.Integer()], Type.Unknown()),
  }),
);

interface Cell {
  readonly location: Reference;
  readonly inputs: Reference[];
}

// Send just the rectangles. Changes come first, followed by each formula's
// location and inputs. Sheet numbers are local to this one review.
function coordinates(changes: Reference[], formulas: Cell[]) {
  const sheets = new Map<string, number>();
  const inputs = formulas.reduce((sum, item) => sum + item.inputs.length, 0);
  const areas = new Uint32Array((changes.length + formulas.length + inputs) * 5);
  const counts = new Uint32Array(formulas.length);
  let offset = 0;
  function write(value: number) {
    areas[offset] = value;
    // Never wrap an engine coordinate (including an unbounded range).
    return areas[offset++] === value;
  }
  function area(source: Reference) {
    let id = sheets.get(source.sheetId);
    if (id === undefined) {
      id = sheets.size;
      sheets.set(source.sheetId, id);
    }
    return (
      write(id) &&
      write(source.firstRow) &&
      write(source.lastRow) &&
      write(source.firstColumn) &&
      write(source.lastColumn)
    );
  }
  if (!changes.every(area)) {
    return undefined;
  }
  for (const [index, cell] of formulas.entries()) {
    counts[index] = cell.inputs.length;
    if (!area(cell.location) || !cell.inputs.every(area)) {
      return undefined;
    }
  }
  return { areas, counts };
}

export function traceWorkbook(changes: Reference[], formulas: Cell[]): Reference[] | undefined {
  const addon = nativeBinding();
  if (!binding.Check(addon)) {
    return undefined;
  }
  const graph = coordinates(changes, formulas);
  if (!graph) {
    return undefined;
  }
  const mask = addon.traceWorkbook(graph.areas, graph.counts, changes.length);
  if (!(mask instanceof Uint8Array) || mask.length !== formulas.length || mask.some((v) => v > 1)) {
    return undefined;
  }
  return formulas.filter((_, index) => mask[index] === 1).map((cell) => cell.location);
}
