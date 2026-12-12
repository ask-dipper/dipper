// After the first page there are no missing dates to fill. A custom week's key
// changes in asRead, but its position, title and value in CSV stay the same.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import Type from "typebox";
import { Compile } from "typebox/compile";
import type { PageReader } from "../cube/client.ts";
import { nativeFile, target } from "../cube/native-file.ts";
import type { Column } from "../cube/schema.ts";
import { zeroWhenEmpty } from "./buckets.ts";
import type { Period } from "./csv.ts";

export interface CsvPage {
  readonly count: number;
  readonly chunks: string[];
}

const binding = Compile(
  Type.Object({
    renderCsv: Type.Function([Type.Unknown(), Type.Unknown(), Type.Unknown()], Type.Unknown()),
  }),
);
const rendered = Compile(
  Type.Object({
    count: Type.Integer({ minimum: 0 }),
    annotation: Type.String(),
    chunks: Type.Array(Type.String()),
  }),
);

/** A cached binary may belong to a different system library, even on the same architecture. */
function loadBinding(file: string): unknown {
  try {
    return createRequire(import.meta.url)(file);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ERR_DLOPEN_FAILED") {
      return undefined;
    }
    throw error;
  }
}

/** When the optional library isn't built, the normal reader handles every page. */
export function csvReader(
  columns: readonly Column[],
  period: Period,
): PageReader<CsvPage> | undefined {
  if (!existsSync(target) || new Set(columns.map(({ name }) => name)).size !== columns.length) {
    return undefined;
  }
  const file = nativeFile();
  if (!existsSync(file)) {
    return undefined;
  }
  const addon = loadBinding(file);
  if (!binding.Check(addon)) {
    return undefined;
  }
  const fields = columns.map(({ name, type, aggType }) => ({
    name,
    numeric: type === "number",
    zero: zeroWhenEmpty(aggType),
  }));
  return async (bytes) => {
    // For the last few rows, a round trip through the worker pool costs more than it saves.
    if (bytes.byteLength < 128 * 1024) {
      return undefined;
    }
    const result = await addon.renderCsv(bytes, fields, period);
    if (!rendered.Check(result)) {
      return undefined;
    }
    const annotation: unknown = JSON.parse(result.annotation);
    return { annotation, page: { count: result.count, chunks: result.chunks } };
  };
}
