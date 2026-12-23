// What the agent asks before it changes a spending limit (concept/models-and-usage.md#caps): whose,
// and the amount each becomes, so the person reads every number they allow.
import { fieldsOf } from "../conversations/write-input.ts";
import type { Wording } from "./approval.ts";

const usd = (amount: unknown): string => `$${String(amount)} a month`;

function workspaceWords(amount: unknown): string {
  return amount === null
    ? "The workspace has no limit."
    : `The agent stops for everyone at ${usd(amount)}.`;
}

function defaultWords(amount: unknown): string {
  return amount === null
    ? "Each person has no limit unless they have their own."
    : `The agent stops for each person at ${usd(amount)}, unless they have their own limit.`;
}

function personWords(person: unknown): string {
  const fields = fieldsOf(person);
  const email = String(fields.get("email"));
  const amount = fields.get("usd");
  return amount === null
    ? `${email} goes back to the limit for each person.`
    : `The agent stops for ${email} at ${usd(amount)}.`;
}

/** usage.limits.set's wording: one sentence for each limit it changes. */
export function limitsWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const people = fields.get("people");
  return {
    question: "Change the AI spending limits?",
    allowing: [
      ...(fields.has("workspaceUsd") ? [workspaceWords(fields.get("workspaceUsd"))] : []),
      ...(fields.has("personUsd") ? [defaultWords(fields.get("personUsd"))] : []),
      ...(Array.isArray(people) ? people.map(personWords) : []),
      "Takes effect straight away.",
    ].join(" "),
  };
}
