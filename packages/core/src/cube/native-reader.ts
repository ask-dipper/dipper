// The optional Node-API module is loaded only when a query needs another page.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import Type, { type Static } from "typebox";
import { Compile } from "typebox/compile";
import { nativeFile, target } from "./native-file.ts";
import type { Column } from "./schema.ts";

const Binding = Type.Object({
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
