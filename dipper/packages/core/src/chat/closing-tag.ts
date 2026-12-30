// Text an AI model reads inside a labeled block, such as <company-context> or <skill>, must not be
// able to end its own block and follow it with text that looks like rules
// (concept/agent-runtime.md). A real closing tag isn't the only risk: an AI model may read a
// lookalike as one, so those are broken up too. The block's attributes, such as a skill's name and
// file, must not be able to end its opening tag either.

/** Spaces and invisible format characters, such as a zero-width space, between a tag's parts. */
const GAP = String.raw`[\s\p{Cf}]*`;
/** "<" as typed, fullwidth, or as an HTML entity. */
const OPEN = String.raw`(?:[<\uFF1C\uFE64]|&lt;|&#0*60;|&#x0*3c;)`;
/** "/" as typed, fullwidth, a fraction or division slash, or as an HTML entity. */
const SLASH = String.raw`(?:[/\uFF0F\u2044\u2215]|&sol;|&#0*47;|&#x0*2f;)`;
/** "-" as typed, or any other dash, such as a non-breaking hyphen or a minus sign. */
const DASH = String.raw`[\p{Pd}\u2212]`;

/** A pattern for one character of a tag's name: itself, or its fullwidth form. */
function nameChar(char: string): string {
  if (char === "-") {
    return DASH;
  }
  const fullwidth = String.fromCodePoint((char.codePointAt(0) ?? 0) + 0xfee0);
  return `[${char}${fullwidth}]`;
}

/**
 * The text with each closing tag of this name broken up, and each lookalike of one: spaced or
 * cased differently, with invisible characters inside, as HTML entities, or in fullwidth or
 * other dash characters. The name is lowercase letters, digits, and hyphens.
 */
export function escapeClosingTag(text: string, name: string): string {
  const letters = Array.from(name, nameChar).join(String.raw`\p{Cf}*`);
  const pattern = new RegExp(`${OPEN}${GAP}${SLASH}${GAP}${letters}`, "giu");
  return text.replaceAll(pattern, `<\\/${name}`);
}

const ENTITIES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  '"': "&quot;",
  "<": "&lt;",
  ">": "&gt;",
};

/** The value with the characters that could end a double-quoted attribute, or its tag, escaped. */
export function escapeAttribute(value: string): string {
  return value.replaceAll(/[&"<>]/gu, (char) => ENTITIES[char] ?? char);
}
