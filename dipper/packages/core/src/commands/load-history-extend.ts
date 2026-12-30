// Moves a configured source's first day earlier without changing its schedules or starting a run.
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { extendHistory } from "../loads/history-extend.ts";
import { Day } from "../dates/calendar.ts";
import { LoadHistory } from "../loads/history.ts";

export const loadHistoryExtend = defineCommand({
  name: "load.history.extend",
  description:
    "Moves the first available day of a configured load earlier, for Developers, when load.history says canExtend. Commits the new start in client.yaml and verifies that Dagster loaded it. Does not start a backfill or change any schedule. Refused while a backfill for the load is active. Returns the updated history.",
  guidance:
    "Use when someone wants to load days before the current history start. Read load.history first. Name the current and earlier dates and say that saving does not start a backfill. Then offer load.history.start. In the chat, when the person wants both, pass both to run_command together, this one first.",
  input: Type.Object(
    {
      load: Type.String({ description: "The load’s name, as load.history gives it." }),
      from: {
        ...Day,
        description: "The new first day, as YYYY-MM-DD in the client's reporting time zone.",
      },
    },
    { additionalProperties: false },
  ),
  output: LoadHistory,
  effects: "write",
  mcp: "developer",
  role: "developer",
  run: async ({ load, from }, context) => {
    return { result: await extendHistory(context, load, from) };
  },
});
