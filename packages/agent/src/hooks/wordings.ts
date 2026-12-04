// The one place a write command's own question is found (concept/commands.md, "The in-app agent
// asks before a write"): each command with words of its own, by name. Its input is checked against
// the command's input schema first, so a wording never reads a field that isn't there; a call the
// schema refuses gets the plain write question, and the command refuses it when it runs.
import { commands } from "@dipper/core";
import { Value } from "typebox/value";
import { ACCESS_WORDINGS } from "./access-wording.ts";
import { fieldsOf, type Worded, type Wording } from "./approval.ts";
import { homeWording } from "./home-wording.ts";
import { LOAD_WORDINGS, publishWording } from "./load-wording.ts";

/**
 * An issue for the Dipper team, as its own text: the person reads the title and the body as they
 * will be sent, not as the call's input.
 */
const issueWording: Worded = (input) => {
  const fields = fieldsOf(input);
  const text = [fields.get("title"), fields.get("body")].filter((each) => typeof each === "string");
  return {
    question: "File this issue with the Dipper team?",
    allowing: [...text, "Goes to Dipper's GitHub."].join("\n\n"),
  };
};

/** Deleting a removed dbt model's leftover table, which can't be undone. */
const dbtCleanupWording: Worded = (input) => ({
  question: `Delete the leftover warehouse table for ${String(fieldsOf(input).get("model"))}?`,
  allowing:
    "This permanently deletes the removed model’s leftover table or view. Dipper checks that nothing still reads it. No files change.",
});

/** Every command with words of its own. Any other write gets the plain question. */
const WORDINGS: ReadonlyMap<string, Worded> = new Map([
  ...Object.entries(LOAD_WORDINGS),
  ...Object.entries(ACCESS_WORDINGS),
  ["home.set", homeWording],
  ["feedback.file", issueWording],
  ["dbt.cleanup", dbtCleanupWording],
  ["draft.publish", publishWording],
]);

const INPUTS = new Map(commands.map((command) => [command.name, command.input]));

/** The command's own wording for this input, or undefined for the plain write question. */
export function wordingOf(name: string, input: unknown): Wording | undefined {
  const worded = WORDINGS.get(name);
  const schema = INPUTS.get(name);
  return worded === undefined || schema === undefined || !Value.Check(schema, input)
    ? undefined
    : worded(input);
}

/** The commands with words of their own, for the test that each still exists. */
export const WORDED = [...WORDINGS.keys()];
