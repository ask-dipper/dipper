import {
  InboxItem,
  InboxList,
  WorkRun,
  type InboxAnswer,
  type InboxMark,
} from "@dipper/core/browser";
import Type from "typebox";
import type { Run } from "./stack-api.ts";

const WorkStopped = Type.Object({ run: WorkRun });
const Id = Type.Object({ id: Type.String() });

function buildInboxCommands(run: Run) {
  return {
    inboxCount: async (signal?: AbortSignal) =>
      (await run("inbox.list", { countOnly: true }, InboxList, signal)).unread,
    inboxList: async (signal?: AbortSignal) =>
      run("inbox.list", { view: "all" }, InboxList, signal),
    inboxGet: async (id: string, signal?: AbortSignal) =>
      run("inbox.get", { id }, InboxItem, signal),
    inboxMark: async (input: InboxMark) => run("inbox.mark", input, InboxItem),
    inboxDiscuss: async (id: string) => run("inbox.discuss", { id }, Id),
    inboxAnswer: async (input: InboxAnswer) => run("inbox.answer", input, InboxItem),
    runSettle: async (id: string, happened: boolean) =>
      run("run.settle", { run: id, happened }, WorkRun),
    workStop: async (id: string) => run("run.cancel", { run: id }, WorkStopped),
  };
}

export type InboxApi = ReturnType<typeof buildInboxCommands>;

export function inboxCommands(run: Run): InboxApi {
  return buildInboxCommands(run);
}
