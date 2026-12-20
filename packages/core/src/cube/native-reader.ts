// The optional Node-API module for large Cube replies.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import Type, { type Static } from "typebox";
import { Compile } from "typebox/compile";
import { nativeFile, target } from "./native-file.ts";
import type { Column } from "./schema.ts";

/** Keep freshness evidence with the checked rows, so the caller never needs to
 * decode the entire response a second time to find out if it came from a rollup. */
export interface DecodedPage<T> {
  readonly annotation: unknown;
  readonly usedRollup: boolean;
  readonly page: T;
}

/** A reader may decline any reply. It must validate the rows and return the
 * original annotation so the client can check it against the expected columns. */
export type PageReader<T> = (bytes: Buffer) => Promise<DecodedPage<T> | undefined>;

export interface DirectPage<T> {
  readonly columns: readonly Column[];
  readonly read: PageReader<T>;
}

export type HeaderReader = (
  bytes: Buffer,
) => Promise<{ annotation: unknown; total?: number } | undefined>;

/** On the first page the annotation must be checked before choosing a row reader. */
export interface FirstPageReader<T> {
  readonly header: HeaderReader;
  readonly prepare: (columns: Column[], total: number | undefined) => PageReader<T> | undefined;
}

const Binding = Type.Object({
  readHeader: Type.Function([Type.Unknown()], Type.Unknown()),
  readTable: Type.Function([Type.Unknown(), Type.Unknown()], Type.Unknown()),
  renderCsv: Type.Function([Type.Unknown(), Type.Unknown(), Type.Unknown()], Type.Unknown()),
});
const binding = Compile(Binding);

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

export function nativeReader(columns: readonly Column[]): Static<typeof Binding> | undefined {
  if (!existsSync(target) || new Set(columns.map(({ name }) => name)).size !== columns.length) {
    return undefined;
  }
  const file = nativeFile();
  const addon = existsSync(file) ? loadBinding(file) : undefined;
  return binding.Check(addon) ? addon : undefined;
}

/** A round trip through the worker pool costs more than it saves on small replies. */
export const MIN_NATIVE_BYTES = 128 * 1024;

const header = Compile(
  Type.Object({ annotation: Type.String(), total: Type.Optional(Type.Integer({ minimum: 0 })) }),
);

/** Inspect the first reply without building a JavaScript object for every row. */
export const readHeader: HeaderReader = async (bytes) => {
  if (bytes.byteLength < MIN_NATIVE_BYTES) {
    return undefined;
  }
  const result = await nativeReader([])?.readHeader(bytes);
  if (!header.Check(result)) {
    return undefined;
  }
  const annotation: unknown = JSON.parse(result.annotation);
  return result.total === undefined ? { annotation } : { annotation, total: result.total };
};
