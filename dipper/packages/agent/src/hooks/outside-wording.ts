// What Dipper asks before a function changes something in another tool, and before an admin says who
// may (concept/connections.md#making-changes). The list is Dipper's own, made from the requests the
// function asked for, never from what the function or the AI model says of them.
import { ApplyInput, applyWords, dataHoursOf, fieldsOf } from "@dipper/core";
import { Value } from "typebox/value";
import type { WritePreview } from "../runtime.ts";
import { textsOf, type Wording } from "./approval.ts";

/** What a routine that applies a function's changes does each time, or what one yes makes now. */
function applyWording(input: unknown, shown?: WritePreview): Wording | undefined {
  if (!Value.Check(ApplyInput, input)) {
    return undefined;
  }
  const given = [input.tables, input.params].flatMap((each) =>
    each === undefined || Object.keys(each).length === 0 ? [] : [JSON.stringify(each)],
  );
  const limits = `It makes none if it asks for more, or if its data is more than ${String(dataHoursOf(input))} hours old.`;
  const withInput = given.length === 0 ? "" : `Run with ${given.join(" and ")}. `;
  if (shown?.summary === undefined) {
    return { question: `${applyWords(input)}?`, effect: `${withInput}${limits}` };
  }
  const count = shown.summary.split("\n").length;
  const changes = `${String(count)} change${count === 1 ? "" : "s"}`;
  return {
    question: `Make ${changes} in other tools with ${input.name}?`,
    effect: `${withInput}Sends ${count === 1 ? "the change" : `the ${changes}`} shown, once. Takes effect there straight away.`,
    sends: shown.summary,
  };
}

function shareWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const named = [...textsOf(fields.get("people")), ...textsOf(fields.get("groups"))];
  return {
    question: `Change who may make changes through the connection ${String(fields.get("connection"))}?`,
    effect: [
      named.length === 0
        ? "Only developers and admins may, and nobody else."
        : `Developers and admins may, and these people and groups:\n${named.map((each) => `- ${each}`).join("\n")}`,
      "They can run the functions that change things through it, and turn on routines that do. Holds from the next run.",
    ].join("\n\n"),
  };
}

export const OUTSIDE_WORDINGS: Readonly<
  Record<string, (input: unknown, shown?: WritePreview) => Wording | undefined>
> = {
  "function.apply": applyWording,
  "connection.share": shareWording,
};
