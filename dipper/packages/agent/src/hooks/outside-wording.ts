// What Dipper asks before a function changes something in another tool, and before an admin says who
// may (concept/connections.md#making-changes). The list is Dipper's own, made from the requests the
// function asked for, never from what the function or the AI model says of them.
import {
  ApplyInput,
  applyWords,
  counted,
  dataHoursOf,
  fieldsOf,
  FunctionWriteInput,
  LATER_STEPS,
  limitOf,
  listed,
} from "@dipper/core";
import { Value } from "typebox/value";
import type { Question } from "../browser.ts";
import { ALLOW_FUNCTION, ALLOW_ONCE } from "../conversations/permission-choices.ts";
import type { WritePreview } from "../runtime.ts";
import { textsOf, type Wording } from "./approval.ts";
import { nameOf, plainly, removeServerWording } from "./mcp-wording.ts";

/** What becomes of the changes listed, a line each, once the person allows them. */
function nowWording(list: string, waits = false): string {
  const count = list.split("\n").length;
  const changes = count === 1 ? "the change" : `the ${counted(count, "change")}`;
  return waits
    ? `Starts with ${changes} shown. ${LATER_STEPS}`
    : `Makes ${changes} shown, and they take effect there straight away.`;
}

/** What a routine that applies a function's changes does each time, or what a yes in chat allows. */
function applyWording(input: unknown, shown?: WritePreview): Wording | undefined {
  if (!Value.Check(ApplyInput, input)) {
    return undefined;
  }
  const given = [input.tables, input.params].flatMap((each) =>
    each === undefined || Object.keys(each).length === 0 ? [] : [JSON.stringify(each)],
  );
  const withInput = given.length === 0 ? "" : `Run with ${given.join(" and ")}. `;
  const most = counted(limitOf(input), "change");
  const stops = `It stops at ${most}, and the changes it made by then stay.`;
  if (shown?.summary === undefined) {
    const old = `It makes none if its data is more than ${String(dataHoursOf(input))} hours old.`;
    return { question: `${applyWords(input)}?`, effect: `${withInput}${stops} ${old}` };
  }
  const { passes, tools = [], waits } = shown.changes ?? {};
  return {
    question: `Let ${input.name} make changes in ${tools.length === 0 ? "other tools" : listed(tools)}?`,
    effect: [
      `${withInput}${nowWording(shown.summary, waits)} ${stops}`,
      ...(passes === undefined ? [] : [passes]),
      `“${ALLOW_FUNCTION}” also lets it run again as you without asking, in chat or on a schedule, with any inputs and up to ${most} each time. You won’t see those changes before they’re sent.`,
    ].join("\n\n"),
    sends: shown.summary,
  };
}

/** What the person can answer about a function that changes other tools now. */
export const APPLY_CHOICES: Question["options"] = [
  { label: ALLOW_FUNCTION, description: "Runs it now, and later without asking you." },
  { label: ALLOW_ONCE, description: "Runs it now, and asks you again next time." },
  { label: "Don't allow", description: "" },
];

/** Who may use a connection, and what that lets them do. */
function shareWording(input: unknown, shown?: WritePreview): Wording {
  const fields = fieldsOf(input);
  const named = [...textsOf(fields.get("people")), ...textsOf(fields.get("groups"))];
  const others =
    named.length === 0
      ? "Only developers and admins may, and nobody else."
      : `Developers and admins may, and these people and groups:\n${named.map((each) => `- ${plainly(each)}`).join("\n")}`;
  const name = nameOf(input, shown);
  const mcp = fields.get("kind") === "mcp";
  return {
    question: mcp
      ? `Change who may use the MCP server ${name}?`
      : `Change who may make changes through the connection ${name}?`,
    effect: [
      fields.get("everyone") === true ? "Everyone in the workspace may." : others,
      mcp
        ? "Holds in every chat and routine, straight away."
        : "They can run the functions that change things through it, and turn on routines that do. Holds from the next run.",
    ].join("\n\n"),
  };
}

const removeWording = (input: unknown, shown?: WritePreview): Wording =>
  fieldsOf(input).get("kind") === "mcp"
    ? removeServerWording(input, shown)
    : {
        question: `Remove the connection ${nameOf(input, shown)}?`,
        effect:
          "Dipper forgets its address and its key. The functions that use it stop working. Nothing changes in the tool itself.",
      };

/** Saving a function's table in the warehouse, where models and metrics may already read it. */
function writeResultWording(input: unknown): Wording | undefined {
  if (!Value.Check(FunctionWriteInput, input)) {
    return undefined;
  }
  return {
    question: `Save the result of ${input.name} as the table ${input.table}?`,
    effect: `Runs the function, then replaces every row raw_functions.${input.table} holds now, if it exists. Whatever reads the table shows the new rows after the next build. It keeps its rows if the function returns none or fails.`,
  };
}

export const OUTSIDE_WORDINGS: Readonly<
  Record<string, (input: unknown, shown?: WritePreview) => Wording | undefined>
> = {
  "function.apply": applyWording,
  "function.write": writeResultWording,
  "connection.share": shareWording,
  "connection.remove": removeWording,
};
