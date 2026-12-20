// DuckDB's JSON converter prints a different timestamp syntax. For a large
// vector, send integer ticks to the optional library once and get Cube's
// final strings back, with no intermediate text to split and reformat.
import {
  DuckDBDateVector,
  DuckDBTimestampMillisecondsVector,
  DuckDBTimestampNanosecondsVector,
  DuckDBTimestampSecondsVector,
  DuckDBTimestampVector,
  type DuckDBVector,
} from "@duckdb/node-api";
import Type from "typebox";
import { Compile } from "typebox/compile";
import type { Column } from "../cube/schema.ts";
import { nativeBinding } from "../native/file.ts";

const binding = Compile(
  Type.Object({ sqlTimes: Type.Function([Type.Unknown(), Type.String()], Type.Unknown()) }),
);
const MISSING = -(1n << 63n);
const WIDTH = "0000-00-00T00:00:00.000".length;
type TimeReader = (index: number) => string | null;

function ticks(vector: DuckDBVector) {
  if (vector instanceof DuckDBTimestampVector) {
    return { unit: "micros", read: (i: number) => vector.getItem(i)?.micros };
  }
  if (vector instanceof DuckDBDateVector) {
    return { unit: "days", read: (i: number) => vector.getItem(i)?.days };
  }
  if (vector instanceof DuckDBTimestampSecondsVector) {
    return { unit: "seconds", read: (i: number) => vector.getItem(i)?.seconds };
  }
  if (vector instanceof DuckDBTimestampMillisecondsVector) {
    return { unit: "millis", read: (i: number) => vector.getItem(i)?.millis };
  }
  if (vector instanceof DuckDBTimestampNanosecondsVector) {
    return { unit: "nanos", read: (i: number) => vector.getItem(i)?.nanos };
  }
  return undefined;
}

function pack(read: (i: number) => number | bigint | undefined, count: number) {
  const values = new BigInt64Array(count);
  for (let i = 0; i < count; i += 1) {
    const value = read(i);
    // A real timestamp with the reserved bit pattern needs DuckDB's formatter.
    if (value === MISSING) {
      return undefined;
    }
    values[i] = value === undefined ? MISSING : BigInt(value);
  }
  return values;
}

/** Resolve the library at most once per result. Skip tiny chunks and bound
 * extra storage for very wide results to 65,536 fixed-width slots per chunk. */
export function timeColumns(
  columns: readonly Column[],
): (vector: DuckDBVector, count: number) => TimeReader | undefined {
  const width = columns.filter((column) => column.type === "time").length;
  let addon: unknown;
  return (vector: DuckDBVector, count: number) => {
    if (count < 1024 || count * width > 65_536) {
      return undefined;
    }
    if (addon === undefined) {
      addon = nativeBinding() ?? null;
    }
    const source = ticks(vector);
    if (!source || !binding.Check(addon)) {
      return undefined;
    }
    const values = pack(source.read, count);
    const text = values && addon.sqlTimes(values, source.unit);
    if (typeof text !== "string" || text.length !== WIDTH * count) {
      return undefined;
    }
    return (i: number) => (text[i * WIDTH] === " " ? null : text.slice(i * WIDTH, (i + 1) * WIDTH));
  };
}
