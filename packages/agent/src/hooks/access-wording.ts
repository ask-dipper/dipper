// What the agent asks before it changes access.yaml, in Dipper's own words: which group or person,
// and what changes (concept/access.md#changing-people-and-groups). Each change commits as the
// person and takes effect on the next request.
import { listed } from "@dipper/core";
import { fieldsOf } from "../conversations/write-input.ts";
import { always, type Fields, type Worded, type Wording } from "./approval.ts";

const COMMITS = "Dipper commits the change to access.yaml as you. Takes effect straight away.";

/** What Dipper says when a change gives people pii, which shows customer names and emails. */
const PII = "They will see customer names and emails everywhere in Dipper.";

const emailsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((each) => typeof each === "string") : [];

const sentences = (...parts: (string | undefined)[]): string =>
  [...parts.filter((part) => part !== undefined && part !== ""), COMMITS].join(" ");

function createWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const people = emailsOf(fields.get("people"));
  return {
    question: `Add the group ${String(fields.get("group"))}?`,
    allowing: sentences(
      `For "${String(fields.get("description"))}".`,
      people.length === 0 ? "With nobody in it yet." : `With ${listed(people)} in it.`,
    ),
  };
}

const describing =
  (noun: "group" | "scope"): Worded =>
  (input) => {
    const fields = fieldsOf(input);
    return {
      question: `Change what the ${noun} ${String(fields.get(noun))} is for?`,
      allowing: sentences(`To "${String(fields.get("description"))}".`),
    };
  };

/** "a@x.com and the group finance", from a scope command's people and groups. */
function holdersOf(fields: Fields): string {
  const groups = emailsOf(fields.get("groups")).map((group) => `the group ${group}`);
  return listed([...emailsOf(fields.get("people")), ...groups]);
}

function scopeCreateWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const holders = holdersOf(fields);
  return {
    question: `Add the scope ${String(fields.get("scope"))}?`,
    allowing: sentences(
      `For "${String(fields.get("description"))}".`,
      holders === "" ? "With nobody holding it yet." : `Given to ${holders}.`,
      "It hides nothing until a cube's access policy names it.",
    ),
  };
}

function scopeGiveWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const scope = String(fields.get("scope"));
  const everyone =
    emailsOf(fields.get("groups")).length > 0
      ? "Everyone in a group that carries it holds it."
      : "";
  return {
    question: `Give ${scope} to ${holdersOf(fields)}?`,
    allowing: sentences(everyone, scope === "pii" ? PII : undefined),
  };
}

function removeWording(input: unknown): Wording {
  const group = String(fieldsOf(input).get("group"));
  return {
    question: `Remove the group ${group}?`,
    allowing: sentences(
      `Everyone in it leaves it. Apps, hubs, events, and skills stop naming it, and each cube's access policy line for ${group} goes, in one commit. People who saw something only through ${group} no longer see it.`,
    ),
  };
}

function scopeRemoveWording(input: unknown): Wording {
  const scope = String(fieldsOf(input).get("scope"));
  return {
    question: `Remove the scope ${scope}?`,
    allowing: sentences(
      `Nobody holds ${scope} any more, and it comes out of access.yaml, in one commit.`,
    ),
  };
}

const article = (role: unknown): string => (role === "editor" ? "an" : "a");

function personAddWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const role = fields.get("role");
  const groups = emailsOf(fields.get("groups"));
  const scopes = emailsOf(fields.get("scopes"));
  return {
    question: `Let ${String(fields.get("email"))} sign in to Dipper as ${article(role)} ${String(role)}${fields.get("admin") === true ? " and an admin" : ""}?`,
    allowing: sentences(
      groups.length === 0 ? "In no group." : `In the groups ${listed(groups)}.`,
      scopes.length === 0 ? undefined : `With the scopes ${listed(scopes)}.`,
      scopes.includes("pii") ? PII : undefined,
    ),
  };
}

function personChangeWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const [email, role, admin] = [
    String(fields.get("email")),
    fields.get("role"),
    fields.get("admin"),
  ];
  const becomes = [
    ...(typeof role === "string" ? [`${article(role)} ${role}`] : []),
    ...(admin === true ? ["an admin"] : []),
  ];
  const parts = [
    ...(becomes.length === 0 ? [] : [`Make ${email} ${becomes.join(" and ")}`]),
    ...(admin === false ? [`${becomes.length === 0 ? "Take" : "take"} admin from ${email}`] : []),
  ];
  return { question: `${parts.join(", and ")}?`, allowing: sentences() };
}

/** Each op's wording, by its name in access.edit. */
const WORDINGS: Readonly<Record<string, Worded>> = {
  "group.create": createWording,
  "group.describe": describing("group"),
  "group.add_people": always(
    (fields) =>
      `Add ${listed(emailsOf(fields.get("people")))} to the group ${String(fields.get("group"))}?`,
    sentences(),
  ),
  "group.remove_people": always(
    (fields) =>
      `Remove ${listed(emailsOf(fields.get("people")))} from the group ${String(fields.get("group"))}?`,
    sentences(),
  ),
  "group.rename": always(
    (fields) => `Rename the group ${String(fields.get("group"))} to ${String(fields.get("to"))}?`,
    sentences(
      "Every app, hub, event, skill, and cube access policy that names it changes with it, in one commit.",
    ),
  ),
  "group.remove": removeWording,
  "scope.create": scopeCreateWording,
  "scope.describe": describing("scope"),
  "scope.give": scopeGiveWording,
  "scope.take": always(
    (fields) => `Take ${String(fields.get("scope"))} from ${holdersOf(fields)}?`,
    sentences("Someone who also holds it through a group keeps it."),
  ),
  "scope.rename": always(
    (fields) => `Rename the scope ${String(fields.get("scope"))} to ${String(fields.get("to"))}?`,
    sentences(
      "Everyone who holds it keeps it under the new name, and each cube access policy that names it changes with it, in one commit.",
    ),
  ),
  "scope.remove": scopeRemoveWording,
  "person.add": personAddWording,
  "person.change": personChangeWording,
  "person.remove": always(
    (fields) => `Remove ${String(fields.get("email"))} from Dipper?`,
    sentences("They can't sign in any more, and their API tokens stop working."),
  ),
};

/** The op's wording, from its name under op. */
function opWording(op: unknown): Wording | undefined {
  const name = fieldsOf(op).get("op");
  return typeof name === "string" ? WORDINGS[name]?.(op) : undefined;
}

/**
 * access.edit's wording: one op's own, or for several, each one's question in order, since they
 * commit together.
 */
function editWording(input: unknown): Wording | undefined {
  const ops = fieldsOf(input).get("ops");
  const wordings = Array.isArray(ops) ? ops.map(opWording) : [];
  const [only] = wordings;
  if (wordings.length === 1) {
    return only;
  }
  const questions = wordings.map((each) => each?.question ?? "Change access.yaml?");
  return {
    question: `Make these ${String(wordings.length)} changes to who can sign in and what they see?`,
    allowing: sentences(
      questions.map((each) => each.replace(/\?$/u, ".")).join(" "),
      "All of them happen, or none does.",
    ),
  };
}

/** The wording of each command that changes access.yaml, by its name. */
export const ACCESS_WORDINGS: Readonly<Record<string, Worded>> = {
  "access.edit": editWording,
  "access.person.invite": always(
    (fields) => `Email ${String(fields.get("email"))} an invite?`,
    "Dipper emails them that you invited them, with a link to the sign-in page. Nothing in access.yaml changes.",
  ),
};
