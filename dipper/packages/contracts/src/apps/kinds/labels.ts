// The labels a table gives its columns in place of the dataset's (concept/apps.md#column-labels):
// what `labels` holds, what is wrong with it, and the columns as the table names them. Browser
// code reads this too.
import Type, { type Static } from "typebox";
import type { Column } from "../../cube/schema.ts";
import { Field, matchesColumn, Title } from "./parts.ts";

export const Labels = Type.Record(Field, Title, {
  description:
    "Headers for single columns, by field name, in place of the dataset's, such as { share: Share of revenue }. SQL names like period_name display as Period name by default: label it here instead of quoting a name with spaces in the SQL. Each field must be one the table shows.",
});
export type Labels = Static<typeof Labels>;

/** The dataset's columns, each under the label the component gives it, if any. */
export function withLabels(columns: readonly Column[], labels: Labels | undefined): Column[] {
  if (labels === undefined) {
    return [...columns];
  }
  return columns.map((column) => {
    // A time dimension is labelled by its own name, and comes back under its bucket.
    const field = Object.hasOwn(labels, column.name)
      ? column.name
      : Object.keys(labels).find((name) => matchesColumn(column, name));
    const label = field === undefined ? undefined : labels[field];
    return label === undefined ? column : { ...column, title: label, shortTitle: label };
  });
}
