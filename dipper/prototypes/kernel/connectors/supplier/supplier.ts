// Sends an order to a supplier. An email can't be taken back, and sent twice it is two orders.
export type Supplier = (order: { readonly to: string; readonly name: string; readonly csv: string }) => Promise<void>;

const cell = (value: string | number): string => {
  // A spreadsheet would run a text that starts like a formula.
  const text = typeof value === "string" && /^[=+\-@\t]/.test(value) ? `'${value}` : String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
export const csv = (rows: readonly Readonly<Record<string, string | number>>[]): string =>
  [Object.keys(rows[0] ?? {}), ...rows.map((row) => Object.values(row))].map((row) => row.map(cell).join(",")).join("\n");
