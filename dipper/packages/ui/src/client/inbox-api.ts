import {
  callOf,
  InboxItem,
  InboxList,
  InboxPeople,
  InboxPermission,
  QueryResult,
  RoutineView,
  WorkRun,
  type InboxAdd,
  type InboxAnswer,
  type InboxGrant,
  type InboxMark,
  type InboxSend,
} from "@dipper/core/browser";
import Type from "typebox";
import type { Run } from "./stack-api.ts";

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
    inboxPeople: async (signal?: AbortSignal) => run("inbox.people", {}, InboxPeople, signal),
    inboxDiscuss: async (id: string) => run("inbox.discuss", { id }, Id),
    inboxAdd: async (input: InboxAdd) => run("inbox.add", input, InboxItem),
    inboxSend: async (input: InboxSend) => run("inbox.send", input, InboxItem),
    inboxAnswer: async (input: InboxAnswer) => run("inbox.answer", input, InboxItem),
    workGet: async (id: string) => run("run.get", { run: id }, WorkRun),
    workRetry: async (id: string) => run("run.retry", { run: id }, WorkRun),
    runSettle: async (id: string, happened: boolean) =>
      run("run.settle", { run: id, happened }, WorkRun),
    inboxRemove: async (id: string, version: number) =>
      run("inbox.remove", { id, version, confirm: true }, Id),
    inboxChart: async (id: string, message: string, attachment: number, signal?: AbortSignal) =>
      run("inbox.chart", { id, message, attachment }, QueryResult, signal),
    inboxPermissions: async () => run("inbox.permissions", {}, Type.Array(InboxPermission)),
    inboxGrant: async (input: InboxGrant) => run("inbox.grant", input, InboxPermission),
    inboxRevoke: async (id: string) => run("inbox.revoke", { id }, Id),
    onMessage: async (input: { name: string; prompt: string; senders: string[] }) =>
      run("routine.create", input, RoutineView),
    /** Permits what the routine's own task does, and turns it on. */
    permitTask: async ({ id, task }: Pick<RoutineView, "id" | "task">) => {
      if (task) {
        await run("routine.grant.add", { id, ...callOf(task) }, RoutineView);
      }
      await run("routine.resume", { id }, RoutineView);
    },
    changeSenders: async (id: string, senders: string[]) =>
      run("routine.update", { id, senders }, RoutineView),
  };
}

export type InboxApi = ReturnType<typeof buildInboxCommands>;

export function inboxCommands(run: Run): InboxApi {
  return buildInboxCommands(run);
}
