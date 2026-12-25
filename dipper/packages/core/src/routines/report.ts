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

/** What a command says it did, such as the orders that order.suggest wrote down. */
function saidIn(result: unknown): string | undefined {
  const summary = fieldsOf(result).get("summary");
  return typeof summary === "string" ? summary : undefined;
}

export const reportOf = (call: OneCall, result: unknown): string =>
  whole(dataWords(result) ?? [saidIn(result) ?? didWords(call, result)], `${call.command} ran.`);
