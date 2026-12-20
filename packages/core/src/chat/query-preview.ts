// Only the saved number tags use a capped query. A follow-up chart needs
// the original result including all of the rows beyond the display limit.
import Type from "typebox";
import { Compile } from "typebox/compile";
import { nativeBinding } from "../native/file.ts";

const binding = Compile(
  Type.Object({ queryPreview: Type.Function([Type.String(), Type.Integer()], Type.Unknown()) }),
);

// A wide result can be large even with no rows to discard. Count likely
// boundaries in the tool's compact JSON only as a cost estimate. The parser
// still checks every row and determines the actual cutoff.
function manyRows(text: string, limit: number): boolean {
  let offset = text.indexOf('"rows":[');
  for (let i = 0; i < limit * 3 && offset >= 0; i++) {
    offset = text.indexOf("},{", offset + 3);
  }
  return offset >= 0;
}

/** The caller applies the usual result and query schemas to the retained JSON. */
export function queryPreview(text: string, limit: number): string {
  if (
    text.length < 256 * 1024 ||
    !text.startsWith('{"result":{') ||
    !manyRows(text, limit) ||
    !text.isWellFormed()
  ) {
    return text;
  }
  const addon = nativeBinding();
  const preview = binding.Check(addon) ? addon.queryPreview(text, limit) : undefined;
  return typeof preview === "string" ? preview : text;
}
