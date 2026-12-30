// Restoring an app's earlier version keeps the tables and columns people have saved records in since,
// so taking its code back never loses a record.
import { mergePreservedTables } from "@dipper/contracts";
import { stringify } from "yaml";
import { CommandError } from "../../errors.ts";
import { WRITTEN_OUT } from "../../repo/yaml-print.ts";
import { parseTablesIn } from "./check.ts";

type Files = Readonly<Record<string, string>>;

function tablesToRestore(files: Files, version: string) {
  const { tables, problems } = parseTablesIn(files);
  if (problems.length > 0) {
    throw new CommandError(
      "invalid_input",
      `Cannot restore the app safely. Check the table definitions in ${version}: ${problems.join(" ")}`,
    );
  }
  return tables;
}

/** The earlier version's files, with the live tables and columns it lacked. */
export function restoredFiles(
  published: Files,
  earlier: Files,
  short: string,
): { readonly files: Record<string, string>; readonly preserved: boolean } {
  const merged = mergePreservedTables(
    tablesToRestore(published, "the published app"),
    tablesToRestore(earlier, `version ${short}`),
  );
  if (!merged.ok) {
    throw new CommandError(
      "invalid_input",
      `Cannot restore ${short} safely: ${merged.problems.join(" ")}`,
    );
  }
  return {
    files: Object.fromEntries([
      ...Object.entries(earlier).filter(([path]) => !path.startsWith("tables/")),
      ...Object.entries(merged.tables).map(([name, schema]): [string, string] => [
        `tables/${name}.yaml`,
        stringify(schema, { ...WRITTEN_OUT, lineWidth: 100 }),
      ]),
    ]),
    preserved: merged.preservedTables.length + merged.preservedColumns.length > 0,
  };
}
