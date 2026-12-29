// The person's own account (concept/settings.md#your-account): who Dipper takes them for, and the
// name it shows for them, and how technical its words are with them.
import Type from "typebox";
import { identityIn, parseAccess } from "../access/access.ts";
import { FluencyChoice, NAME_LIMIT, NamedPerson, Whoami } from "../access/accounts.ts";
import { fluencyOf } from "../access/fluency.ts";
import { personOf } from "../access/person.ts";
import { readAccessFile } from "../access/file.ts";
import { defineCommand } from "../command.ts";
import type { Surface } from "../calls/caller.ts";
import { CommandError } from "../errors.ts";
import { kept } from "../kept.ts";
import { NOTHING, strict } from "../strict.ts";
import { credentialAllowsWrite } from "../surface.ts";
import { needsSignIn } from "./sign-in-store.ts";

/** How the call reached Dipper, in the words whoami gives. */
function connection(surface: Surface): Whoami["connection"] {
  return {
    surface: surface.name,
    ...("via" in surface ? { via: surface.via } : {}),
    ...(surface.name === "mcp" ? { profile: surface.profile ?? "analyst" } : {}),
    write: credentialAllowsWrite(surface),
  };
}

export const whoami = defineCommand({
  name: "whoami",
  description:
    "Says who you are to Dipper: your email, name, role, whether you are an admin, your groups and scopes, the admins who can change them, how technical Dipper's words are with you, and how you are connected, with whether this connection may change anything.",
  input: NOTHING,
  output: Whoami,
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (_input, context) => {
    const text = await readAccessFile(context.repoDir);
    const {
      email,
      role,
      admin,
      support,
      groups,
      scopes = [],
      routine,
    } = identityIn(text, context.person.email).person;
    const admins = parseAccess(text).people.filter((each) => each.admin);
    return {
      result: {
        email,
        ...(routine === undefined ? await context.accounts?.profile(email) : { name: routine }),
        role,
        admin,
        support,
        groups: [...groups],
        scopes: [...scopes],
        admins: admins.map((each) => each.email),
        fluency: await fluencyOf(context),
        connection: connection(context.surface),
      },
    };
  },
});

export const personNameSet = defineCommand({
  name: "person.name.set",
  description:
    "Changes your own name, which Dipper shows beside your email. Nobody can change someone else's.",
  input: Type.Object(
    { name: Type.String({ pattern: "\\S", maxLength: NAME_LIMIT, description: "Your name." }) },
    strict,
  ),
  output: NamedPerson,
  effects: "write",
  role: "viewer",
  mcp: "developer",
  example: { name: "Sam Rivera" },
  run: async ({ name: typed }, context) => {
    const { accounts, person, surface } = context;
    const agent = surface.name === "chat" || surface.name === "mcp";
    if (
      (surface.name === "web" && surface.via === "picker") ||
      (agent && context.pickerEnabled === true)
    ) {
      throw new CommandError(
        "forbidden",
        "The picker shows Dipper as someone else, whose name isn't yours to change.",
      );
    }
    if (accounts === undefined) {
      throw needsSignIn(context, "Changing your name", "names");
    }
    const name = typed.trim();
    if (!(await accounts.rename(person.email, name))) {
      throw new CommandError(
        "not_found",
        `${person.email} has never signed in, so there is no account to name yet.`,
      );
    }
    return { result: { email: person.email, name } };
  },
});

export const personFluencySet = defineCommand({
  name: "person.fluency.set",
  description:
    "Sets how technical Dipper's words are with you, in chat and on its pages. It changes only the wording, never what you may see or do. whoami says what it is now.",
  input: FluencyChoice,
  output: FluencyChoice,
  effects: "write",
  // The person's own, seen by nobody else, and as easily set back.
  unasked: true,
  role: "viewer",
  mcp: false,
  example: { fluency: "data" },
  run: async ({ fluency }, context) => {
    await kept(context.fluency, "How technical Dipper talks is").set(personOf(context), fluency);
    return { result: { fluency } };
  },
});
