// One matcher per catalog read. Preserve String.toLowerCase even for Unicode
// that folds to ASCII. Only regular, nonempty names can use the native scan.
import Type from "typebox";
import { Compile } from "typebox/compile";
import { nativeBinding } from "../native/file.ts";

const words = Type.Array(Type.String());
const binding = Compile(
  Type.Object({ martWords: Type.Function([Type.String(), words], Type.Unknown()) }),
);
const result = Compile(words);

export function martWords(names: string[]): (sql: string) => string[] {
  let addon: unknown;
  return (sql) => {
    const text = sql.toLowerCase();
    if (text.length >= 65_536 && !names.includes("")) {
      if (addon === undefined) {
        addon = nativeBinding() ?? null;
      }
      const found = binding.Check(addon) ? addon.martWords(text, names) : undefined;
      if (result.Check(found)) {
        return found;
      }
    }
    return text.split(/[^a-z0-9_]+/);
  };
}
