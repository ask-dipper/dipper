// The backstop for results that reach a model for someone without the pii scope
// (concept/privacy-and-retention.md#what-reaches-a-model): any string that looks like an email
// address or a phone number is masked, even in a column no flag caught.

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

/**
 * A number with a leading +, or a 3-3-4 number with separators, such as (555) 123-4567. Dates,
 * timestamps, plain numbers, and ids have no such shape.
 */
const PHONE = /\+\d(?:[ ().-]{0,2}\d){7,14}|(?:\(\d{3}\) ?|\b\d{3}[ .-])\d{3}[ .-]\d{4}\b/g;

const EMAIL_MASK = "[email]";
const PHONE_MASK = "[phone]";

/** Whether contacts may be shown to an AI model acting for these groups. */
export const seesContacts = (groups: readonly string[]): boolean => groups.includes("pii");

/** Whether the text contains a placeholder emitted by contact masking. */
export const hasContactMask = (text: string): boolean =>
  text.includes(EMAIL_MASK) || text.includes(PHONE_MASK);

/** The emails that stay as written, in lowercase. */
type Kept = ReadonlySet<string>;

const NONE: Kept = new Set();

/**
 * Returns the value with every email address and phone number in its strings masked. An email in
 * `keep`, which holds lowercase addresses, stays as written.
 */
export function maskContacts(value: string, keep?: Kept): string;
export function maskContacts(value: unknown, keep?: Kept): unknown;
export function maskContacts(value: unknown, keep: Kept = NONE): unknown {
  if (typeof value === "string") {
    return value
      .replace(EMAIL, (email) => (keep.has(email.toLowerCase()) ? email : EMAIL_MASK))
      .replace(PHONE, PHONE_MASK);
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => maskContacts(item, keep));
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, maskContacts(item, keep)]),
    );
  }
  return value;
}
