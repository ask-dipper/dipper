// Read pages that cannot need missing dates filled. A custom week's key
// changes in asRead, but its position, title and value in CSV stay the same.
import Type from "typebox";
import { Compile } from "typebox/compile";
import { MIN_NATIVE_BYTES, nativeReader, type PageReader } from "../cube/native-reader.ts";
import type { Column } from "../cube/schema.ts";
import { zeroWhenEmpty } from "./buckets.ts";
import type { Period } from "./csv.ts";

export interface CsvPage {
  readonly count: number;
  readonly chunks: string[];
}

const rendered = Compile(
  Type.Object({
    count: Type.Integer({ minimum: 0 }),
    annotation: Type.String(),
    usedRollup: Type.Boolean(),
    chunks: Type.Array(Type.String()),
  }),
);

/** When the optional library isn't built, the normal reader handles every page. */
export function csvReader(
  columns: readonly Column[],
  period: Period,
): PageReader<CsvPage> | undefined {
  const addon = nativeReader(columns);
  if (addon === undefined) {
    return undefined;
  }
  const fields = columns.map(({ name, type, aggType }) => ({
    name,
    numeric: type === "number",
    zero: zeroWhenEmpty(aggType),
  }));
  return async (bytes) => {
    if (bytes.byteLength < MIN_NATIVE_BYTES) {
      return undefined;
    }
    const result = await addon.renderCsv(bytes, fields, period);
    if (!rendered.Check(result)) {
      return undefined;
    }
    const annotation: unknown = JSON.parse(result.annotation);
    return {
      annotation,
      usedRollup: result.usedRollup,
      page: { count: result.count, chunks: result.chunks },
    };
  };
}
