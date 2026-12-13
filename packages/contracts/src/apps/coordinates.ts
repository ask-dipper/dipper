// Positions here and in the grid are zero based. Only A1 addresses go on the wire.
interface Position {
  row: number;
  column: number;
}
export function position(address: string): Position {
  const split = address.search(/[0-9]/);
  const letters = address.slice(0, split);
  const column = (letters.length === 2 ? 26 : 0) + letters.charCodeAt(letters.length - 1) - 65;
  return { row: Number(address.slice(split)) - 1, column };
}

export function addressOf(row: number, column: number): string {
  return (column >= 26 ? "A" : "") + String.fromCodePoint(65 + (column % 26)) + String(row + 1);
}

/** A sheet-qualified absolute reference for the formula engine. */
export function definedReference(name: string, range: string): string {
  const fixed = range.replaceAll(/([A-Z]+)([0-9]+)/g, "$$$1$$$2");
  return `'${name.replaceAll("'", "''")}'!${fixed}`;
}

/** For a range already checked against WorkbookRange. Reject reversed endpoints. */
export function rectangle(
  range: string,
): { start: Position; end: Position; count: number } | undefined {
  const [first = "", last = first] = range.split(":");
  const start = position(first);
  const end = position(last);
  if (start.row > end.row || start.column > end.column) {
    return undefined;
  }
  const count = (end.column - start.column + 1) * (end.row - start.row + 1);
  return { start, end, count };
}

export function addresses(range: string, limit: number): string[] {
  const box = rectangle(range);
  const result: string[] = [];
  if (box && box.count <= limit) {
    for (let row = box.start.row; row <= box.end.row; row += 1) {
      for (let column = box.start.column; column <= box.end.column; column += 1) {
        result.push(addressOf(row, column));
      }
    }
  }
  return result;
}
