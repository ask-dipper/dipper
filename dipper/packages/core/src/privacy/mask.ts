// The backstop for results that reach a model for someone without the pii scope
// (concept/privacy-and-retention.md#what-reaches-a-model): any string that looks like an email
// address or a phone number is masked, even in a column no flag caught.

/**
 * The letters of the scripts that put spaces between words, accents included. Text in others, such
 * as Chinese, can touch an address without being part of it.
 */
export const LETTERS = String.raw`\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{M}`;
const LOCAL_CHAR = new RegExp(`[${LETTERS}0-9._%+\\-]`, "u");
const DOMAIN = new RegExp(
  `@[${LETTERS}0-9\\-]+(?:\\.[${LETTERS}0-9\\-]+)*\\.[${LETTERS}]{2,}`,
  "gu",
);

/**
 * A number with a leading +, or a 3-3-4 number with separators, such as (555) 123-4567. Dates,
 * timestamps, plain numbers, and ids have no such shape.
 */
const PHONE = /\+\d(?:[ ().-]{0,2}\d){7,14}|(?:\(\d{3}\) ?|\b\d{3}[ .-])\d{3}[ .-]\d{4}\b/g;

const EMAIL_MASK = "[email]";
const PHONE_MASK = "[phone]";

/** The pii scope permits contact details, whether held directly or through a group. */
export const seesContacts = (scopes: readonly string[] | undefined): boolean =>
  scopes?.includes("pii") === true;

/** Whether the text contains a placeholder emitted by contact masking. */
export const hasContactMask = (text: string): boolean =>
  text.includes(EMAIL_MASK) || text.includes(PHONE_MASK);

/** The emails that stay as written, in lowercase. */
type Kept = ReadonlySet<string>;

const NONE: Kept = new Set();

/**
 * Search from each @. Starting a greedy address match at every character of a long
 * identifier made a failed search quadratic. Don't reuse text from an earlier address,
 * even if it was one of the workspace emails we kept.
 */
function maskEmails(text: string, keep: Kept): string {
  let end = 0;
  let masked = "";
  for (const match of text.matchAll(DOMAIN)) {
    let start = match.index;
    while (start > end && LOCAL_CHAR.test(text.charAt(start - 1))) {
      start -= 1;
    }
    if (start === match.index) {
      continue;
    }
    masked += text.slice(end, start);
    end = match.index + match[0].length;
    const email = text.slice(start, end);
    masked += keep.size > 0 && keep.has(email.toLowerCase()) ? email : EMAIL_MASK;
  }
  return end === 0 ? text : masked + text.slice(end);
}

/**
 * Keep a detached snapshot of the result. A later change to the original must never add unmasked
 * text to the copy a model reads. A name can be a contact too, as in totals by email. A masked name
 * that another one already has is numbered, so none of their values is lost.
 */
function maskObject(value: object, keep: Kept): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  const alike = new Map<string, number>();
  const entries: [string, unknown][] = Object.entries(value);
  for (const [name, item] of entries) {
    let key = maskContacts(name, keep);
    if (key !== name) {
      const contact = key;
      let count = alike.get(contact) ?? 1;
      while (Object.hasOwn(value, key) || Object.hasOwn(copy, key)) {
        count += 1;
        key = `${contact} ${String(count)}`;
      }
      alike.set(contact, count);
    }
    const masked = maskContacts(item, keep);
    if (key === "__proto__") {
      // SQL aliases may have this name. Assigning it would change the prototype.
      Object.defineProperty(copy, key, {
        value: masked,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    } else {
      copy[key] = masked;
    }
  }
  return copy;
}

/**
 * Returns the value with every email address and phone number in its strings and its objects'
 * names masked. An email in `keep`, which holds lowercase addresses, stays as written.
 */
export function maskContacts(value: string, keep?: Kept): string;
export function maskContacts(value: unknown, keep?: Kept): unknown;
export function maskContacts(value: unknown, keep: Kept = NONE): unknown {
  if (typeof value === "string") {
    const text = value.includes("@") ? maskEmails(value, keep) : value;
    // The shortest match is a plus followed by eight digits.
    return text.length < 9 ? text : text.replace(PHONE, PHONE_MASK);
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => maskContacts(item, keep));
  }
  if (typeof value === "object" && value !== null) {
    return maskObject(value, keep);
  }
  return value;
}
