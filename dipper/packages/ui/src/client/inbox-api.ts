import { InboxItem, InboxList, type InboxMark } from "@dipper/core/browser";
import type { Run } from "./stack-api.ts";

function buildInboxCommands(run: Run) {
  return {
    inboxCount: async (signal?: AbortSignal) =>
      (await run("inbox.list", { countOnly: true }, InboxList, signal)).unread,
    inboxList: async (signal?: AbortSignal) =>
      run("inbox.list", { view: "all" }, InboxList, signal),
    inboxGet: async (id: string, signal?: AbortSignal) =>
      run("inbox.get", { id }, InboxItem, signal),
    inboxMark: async (input: InboxMark) => run("inbox.mark", input, InboxItem),
  };
}

export type InboxApi = ReturnType<typeof buildInboxCommands>;

export function inboxCommands(run: Run): InboxApi {
  return buildInboxCommands(run);
}
