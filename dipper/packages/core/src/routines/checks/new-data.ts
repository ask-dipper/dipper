// The check that is true each time the data it reads has moved on (concept/alerts.md#new-data), so a
// routine can start on new data and not on a number. It goes by the same coverage times that a
// dynamic summary and a result's "as of" do.
import type { Context } from "../../command.ts";
import { CommandError } from "../../errors.ts";
import { coverageOf } from "../../query/coverage.ts";
import { TRIGGERED } from "./preset.ts";
import type { CheckStanding, RoutineCheck } from "./schema.ts";

/** The condition on its rows, which only has to be readable. Its data's times decide. */
export const NEW_DATA_SQL = `SELECT true AS ${TRIGGERED}`;

/** How far the members' data goes. Throws when nobody knows, since nothing could then start on it. */
export async function dataUntil(context: Context, members: readonly string[]): Promise<string> {
  const until = await coverageOf(context, members);
  if (until === null) {
    throw new CommandError(
      "invalid_input",
      "Dipper can't tell when this data last changed, so nothing can start on it. Use a schedule, or a condition on its numbers.",
    );
  }
  return until;
}

/** Whether data came in after the check was made that its last run didn't have. */
export const isNew = (
  { since }: NonNullable<RoutineCheck["newData"]>,
  until: string | null,
  { asOf }: Pick<CheckStanding, "asOf">,
): boolean => until !== null && until > since && until !== asOf;
