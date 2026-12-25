// How an order reaches a supplier. Everything else knows only `Sends`, so another way out, such as
// a supplier's own system, is one more of these.
import type { Mail, SendMail } from "../email.ts";

export interface Parcel {
  readonly to: string;
  /** Who it is for when `to` is the buyer, who forwards it, or null when it goes to them. */
  readonly forward: string | null;
  readonly order: string;
  readonly supplier: string;
  readonly from: string;
  readonly lines: readonly Readonly<Record<string, string | number>>[];
  /** The order in a sentence. */
  readonly words: string;
}

/** Sends one order. A Refused means it certainly didn't go. Any other failure leaves that unknown. */
export type Sends = (parcel: Parcel) => Promise<void>;

/** A spreadsheet runs text that starts with one of these, so it is kept as text. */
const FORMULA = /^[\s]*[=+\-@\t\r|%]/;

function cell(value: string | number): string {
  if (typeof value === "number") {
    return String(value);
  }
  const text = FORMULA.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** A CSV file whose cells a spreadsheet can only show. */
export function csvOf(rows: Parcel["lines"]): string {
  const names = Object.keys(rows[0] ?? {});
  return [names, ...rows.map((row) => names.map((name) => row[name] ?? ""))]
    .map((line) => line.map(cell).join(","))
    .join("\r\n");
}

const mailFor = ({ to, forward, order, supplier, from, lines, words }: Parcel): Mail => ({
  ...{ to, what: `the order ${order}` },
  subject: `Order ${order}`,
  text: [
    ...(forward === null
      ? []
      : [`Please forward this to ${supplier}${forward === "" ? "" : ` at ${forward}`}.`, ""]),
    words,
    "",
    `The attached file has the same. Please use ${order} in any reply. From ${from}.`,
  ].join("\n"),
  replyTo: from,
  files: [{ name: `${order}.csv`, type: "text/csv", text: csvOf(lines) }],
});

export const byEmail =
  (send: SendMail): Sends =>
  async (parcel) =>
    send(mailFor(parcel));
