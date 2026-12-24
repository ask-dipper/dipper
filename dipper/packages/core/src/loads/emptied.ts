// The one table a load refused to empty, as its failure names it: a person can confirm it is empty.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

/** One table of a source, or of one of its connections. */
export const EmptiedTable = Type.Object({
  source: Type.String(),
  connection: Type.Optional(Type.String()),
  table: Type.String(),
});
export type EmptiedTable = Static<typeof EmptiedTable>;

/** How a load says it refused because a table's key listing was empty. */
const Refused = Type.Object({
  refusal_kind: Type.Literal("source_emptied"),
  source: Type.String(),
  table: Type.String(),
});

/** The source and connection a label such as bigquery.vendor names. */
export function labelled(label: string): Pick<EmptiedTable, "source" | "connection"> {
  const [source = label, connection] = label.split(".");
  return { source, ...(connection === undefined ? {} : { connection }) };
}

/** The table a failure's details name, or undefined for any other failure. */
export function emptiedIn(details: Readonly<Record<string, string>>): EmptiedTable | undefined {
  return Value.Check(Refused, details)
    ? { ...labelled(details.source), table: details.table }
    : undefined;
}
