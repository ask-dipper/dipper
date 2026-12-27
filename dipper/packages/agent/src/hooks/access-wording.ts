// What the agent asks before it changes access.yaml, in Dipper's own words: which group or person,
// and what changes (concept/access.md#changing-people-and-groups). Each change commits as the
// person and takes effect on the next request.
import { listed, fieldsOf, WAREHOUSE } from "@dipper/core";
import { always, textsOf, type Fields, type Worded, type Wording } from "./approval.ts";

const NOW = "Takes effect straight away.";
const COMMITS = "Dipper commits the change to access.yaml as you.";

/** What Dipper says when a change gives people pii, which shows customer names and emails. */
const PII = "They will see customer names and emails everywhere in Dipper.";

/** What it says when a change gives people the warehouse scope, which no metric's rules narrow. */
const WAREHOUSE_ACCESS =
  "They can query every warehouse table with SQL. That includes customer details, and numbers that metrics hide from some groups, such as margin.";

/** What a change that gives these scopes shows people, in a sentence for each that needs one. */
const shows = (scopes: readonly string[]): (string | undefined)[] => [
  scopes.includes("pii") ? PII : undefined,
  scopes.includes(WAREHOUSE) ? WAREHOUSE_ACCESS : undefined,
];

const sentences = (...parts: (string | undefined)[]): string =>
  [...parts.filter((part) => part !== undefined && part !== ""), NOW].join(" ");

function createWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const people = textsOf(fields.get("people"));
  return {
    question: `Add the group ${String(fields.get("group"))}?`,
    effect: sentences(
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
      effect: sentences(`To "${String(fields.get("description"))}".`),
    };
  };

/** "a@x.com and the group finance", from a scope command's people and groups. */
function holdersOf(fields: Fields): string {
  const groups = textsOf(fields.get("groups")).map((group) => `the group ${group}`);
  return listed([...textsOf(fields.get("people")), ...groups]);
}

function scopeCreateWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const holders = holdersOf(fields);
  return {
    question: `Add the scope ${String(fields.get("scope"))}?`,
    effect: sentences(
      `For "${String(fields.get("description"))}".`,
      holders === "" ? "With nobody holding it yet." : `Given to ${holders}.`,
      "It hides nothing until some data is set to need it.",
    ),
  };
}

function scopeGiveWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const scope = String(fields.get("scope"));
  const everyone =
    textsOf(fields.get("groups")).length > 0 ? "Everyone in a group that carries it holds it." : "";
  return {
    question: `Give ${scope} to ${holdersOf(fields)}?`,
    effect: sentences(everyone, ...shows([scope])),
  };
}

function removeWording(input: unknown): Wording {
  const group = String(fieldsOf(input).get("group"));
  return {
    question: `Remove the group ${group}?`,
    effect: sentences(
      `Everyone in it leaves it. Apps, hubs, events, and skills stop naming it. People who saw something only through ${group} no longer see it. A new group with that name won't inherit this group's links.`,
    ),
  };
}

function scopeRemoveWording(input: unknown): Wording {
  const scope = String(fieldsOf(input).get("scope"));
  return {
    question: `Remove the scope ${scope}?`,
    effect: sentences(`Nobody holds ${scope} any more.`),
  };
}

const article = (role: unknown): string => (role === "editor" ? "an" : "a");

function personAddWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const role = fields.get("role");
  const groups = textsOf(fields.get("groups"));
  const scopes = textsOf(fields.get("scopes"));
  return {
    question: `Let ${String(fields.get("email"))} sign in to Dipper as ${article(role)} ${String(role)}${fields.get("admin") === true ? " and an admin" : ""}?`,
    effect: sentences(
      groups.length === 0 ? "In no group." : `In the groups ${listed(groups)}.`,
      scopes.length === 0 ? undefined : `With the scopes ${listed(scopes)}.`,
      ...shows(scopes),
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
  return { question: `${parts.join(", and ")}?`, effect: sentences() };
}

/** Each op's wording, by its name in access.edit. */
const WORDINGS: Readonly<Record<string, Worded>> = {
  "group.create": createWording,
  "group.describe": describing("group"),
  "group.add_people": always(
    (fields) =>
      `Add ${listed(textsOf(fields.get("people")))} to the group ${String(fields.get("group"))}?`,
    sentences(),
  ),
  "group.remove_people": always(
    (fields) =>
      `Remove ${listed(textsOf(fields.get("people")))} from the group ${String(fields.get("group"))}?`,
    sentences(),
  ),
  "group.rename": always(
    (fields) => `Rename the group ${String(fields.get("group"))} to ${String(fields.get("to"))}?`,
    sentences("Everything that names it changes with it."),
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
    sentences("Everyone who holds it keeps it under the new name."),
  ),
  "scope.remove": scopeRemoveWording,
  "person.add": personAddWording,
  "person.change": personChangeWording,
  "person.remove": always(
    (fields) => `Remove ${String(fields.get("email"))} from Dipper?`,
    sentences(
      "They can't sign in any more, and their API tokens stop working. A new account at that address won't inherit this person's links.",
    ),
  ),
};

/** The op's wording, from its name under op. */
function opWording(op: unknown): Wording | undefined {
  const name = fieldsOf(op).get("op");
  const worded = typeof name === "string" ? WORDINGS[name]?.(op) : undefined;
  return worded && { ...worded, details: COMMITS };
}

/**
 * access.edit's wording: one op's own, or for several, a line for each in order, with all its own
 * question would say, since they commit together.
 */
function editWording(input: unknown): Wording | undefined {
  const ops = fieldsOf(input).get("ops");
  const wordings = Array.isArray(ops) ? ops.map(opWording) : [];
  const [only] = wordings;
  if (wordings.length === 1) {
    return only;
  }
  const lines = wordings.map((each) => {
    const { question = "Change who can sign in?", effect = "" } = each ?? {};
    return `- ${[question.replace(/\?$/u, "."), effect.replace(NOW, "")].join(" ").trim()}`;
  });
  return {
    question: `Make these ${String(wordings.length)} changes to who can sign in and what they see?`,
    effect: `${lines.join("\n")}\n\n${sentences("All of them happen, or none does.")}`,
    details: COMMITS,
  };
}

/** The wording of each command that changes access.yaml, by its name. */
export const ACCESS_WORDINGS: Readonly<Record<string, Worded>> = {
  "access.edit": editWording,
  "access.person.invite": always(
    (fields) => `Email ${String(fields.get("email"))} an invite?`,
    "Dipper emails them that you invited them, with a link to sign in. What they can see stays the same.",
  ),
};
