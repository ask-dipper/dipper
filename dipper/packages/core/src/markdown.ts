import type { Static, TSchema } from "typebox";
import { parseDocument, stringify } from "yaml";
import { MARKDOWN_PARTS, checkRead, type Checked } from "./parse.ts";

const HEADER_LIMIT = 65_536;

/** No anchors, custom tags or multiple documents. Don't echo a potentially private header on failure. */
function fieldsOf(text: string): Checked<unknown> {
  if (text.length > HEADER_LIMIT) {
    return { problems: ["The YAML header is too long."] };
  }
  try {
    const document = parseDocument(text);
    const issue = document.errors[0] ?? document.warnings[0];
    return issue === undefined
      ? { value: document.toJS({ maxAliasCount: 0 }) }
      : { problems: [`Invalid YAML front matter (${issue.code}).`] };
  } catch {
    return { problems: ["Use plain YAML fields without aliases in the header."] };
  }
}

export function readDocument<const T extends TSchema>(
  schema: T,
  text: string,
): Checked<{ header: Static<T>; body: string }> {
  const parts = MARKDOWN_PARTS.exec(text);
  if (parts === null || parts[1] === undefined) {
    return { problems: ["Start with YAML front matter between --- lines."] };
  }
  const header = checkRead(schema, fieldsOf(parts[1]));
  return "problems" in header ? header : { value: { header: header.value, body: parts[2] ?? "" } };
}

/** Writers check their typed fields before printing. Preserve the body byte for byte. */
export function printDocument(header: object, body: string): string {
  const yaml = stringify(header, { lineWidth: 0, aliasDuplicateObjects: false });
  return `---\n${yaml}---\n${body}`;
}

/** Only for old revisions that didn't store a title. Never save a derived title over the original. */
export function legacyTitle(text: string, fallback: string): string {
  const first = text.trim().split(/[\r\n\u2028\u2029]/u, 1)[0] ?? "";
  const plain = first
    .replace(/^#{1,6}\s+/u, "")
    .replaceAll(/[*_`~]/gu, "")
    .trim();
  return plain.length > 120
    ? `${plain
        .slice(0, 119)
        .replace(/[\uD800-\uDBFF]$/u, "")
        .trimEnd()}…`
    : plain || fallback;
}
