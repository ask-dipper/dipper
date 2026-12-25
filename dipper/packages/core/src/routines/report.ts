// The result of a routine's task in words, for its owner's Inbox.
import { fieldsOf } from "../json.ts";
import type { OneCall } from "../tasks/one.ts";
import { dataWords, whole } from "../workflows/words.ts";

/** What a command that isn't a question did, with the run it started, if it did. */
function didWords({ command }: OneCall, result: unknown): string {
  const run = fieldsOf(fieldsOf(result).get("run"));
  const [id, status] = [run.get("id"), run.get("status")];
  return typeof id === "string" && typeof status === "string"
    ? `${command} started run ${id}, which is ${status}.`
    : `${command} ran.`;
}

export const reportOf = (call: OneCall, result: unknown): string =>
  whole(dataWords(result) ?? [didWords(call, result)], `${call.command} ran.`);
