// What a routine's task reads, checked when it is set up (concept/routines.md#a-routine-without-ai):
// a query on a measure that is gone, or that its owner can't see, would only fail once it is due.
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { checkMembers } from "../cube/client.ts";
import type { QueryInput } from "../cube/schema.ts";
import { FunctionTable } from "../functions/schema.ts";
import { withCalendarSwitch } from "../query/calendar-switch.ts";
import { QueryRunInput } from "../query/input.ts";
import { requestFor } from "../query/request.ts";
import { callOf, type TaskCall } from "./schema.ts";

/** The tables function.run and function.apply take. */
const Tables = Type.Object({ tables: Type.Record(Type.String(), FunctionTable) });

function queriesOf(task: TaskCall): QueryInput[] {
  const { command, input } = callOf(task);
  if (command === "query.run" && Value.Check(QueryRunInput, input)) {
    const { pastLimit: _longer, ...query } = input;
    return [query];
  }
  return command.startsWith("function.") && Value.Check(Tables, input)
    ? Object.values(input.tables).map(({ query }) => query)
    : [];
}

/** Refuses a task whose queries name something the person can't read, without running them. */
export async function checkReads(context: Context, task: TaskCall): Promise<void> {
  await Promise.all(
    queriesOf(task).map(async (input) => {
      const { sql: _sql, total: _total, ...query } = await withCalendarSwitch(input, context);
      await checkMembers(context.cube, requestFor(context, query));
    }),
  );
}
