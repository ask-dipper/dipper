// The checks shared by the commands that read or end a person's own credentials: API tokens,
// connected apps, and sign-ins (concept/access.md#sign-ins-and-connected-apps).
import Type from "typebox";
import { RevokedAccess, type AccountStore } from "../access/accounts.ts";
import { defineCommand, type Command, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { strict } from "../strict.ts";
import { managesCredentials } from "../surface.ts";

/** Why a command that needs sign-in's database can't run here. */
export function needsSignIn({ signsIn }: Context): CommandError {
  return new CommandError(
    "not_set_up",
    signsIn === true
      ? "Dipper's web server keeps sign-ins, so this needs it running. Start it and try again."
      : "Nobody signs in to this Dipper, so it keeps no accounts, tokens, sign-ins, or connected apps.",
  );
}

/**
 * The store, for someone signed in with write access. A personal token, an app, or a sign-in that
 * only reads never learns of the person's other credentials, or ends one.
 */
export function credentialStore<T>(context: Context, store: T | undefined, what: string): T {
  if (!managesCredentials(context.surface)) {
    throw new CommandError(
      "forbidden",
      `Sign in to Dipper's web app or its CLI, with write access, to see or change ${what}.`,
    );
  }
  if (store === undefined) {
    throw needsSignIn(context);
  }
  return store;
}

/** Whose credentials a call covers: the person's own, or everyone's when an admin asks. */
export function ownerOf({ person }: Context, everyone: boolean, what: string): string | undefined {
  if (everyone && !person.admin) {
    throw new CommandError("forbidden", `Only admins can list everyone's ${what}.`);
  }
  return everyone ? undefined : person.email;
}

/** Whose credential a call may end: only the person's own, or anyone's for an admin. */
export const revocableBy = ({ person }: Context): string | undefined =>
  person.admin ? undefined : person.email;

/** A list's input: the person's own, or everyone's for an admin. */
export const OWN_OR_EVERYONE = Type.Object(
  { everyone: Type.Optional(Type.Boolean({ description: "Lists every person's. Admins only." })) },
  strict,
);

/** The command that ends one connected app or sign-in, by the ID its list gives. */
export function endingCommand({
  group,
  description,
  what,
  one,
  end,
}: {
  readonly group: "connection" | "session";
  readonly description: string;
  /** What several are called, such as "connected apps", and what one is. */
  readonly what: string;
  readonly one: string;
  /** Ends it, or answers false when the owner has none with this ID. */
  readonly end: (accounts: AccountStore, id: string, owner?: string) => Promise<boolean>;
}): Command {
  return defineCommand({
    name: `${group}.revoke`,
    webSession: true,
    description,
    input: Type.Object(
      { id: Type.String({ minLength: 1, description: `The ID ${group}.list gives.` }) },
      strict,
    ),
    output: RevokedAccess,
    effects: "write",
    role: "viewer",
    mcp: false,
    agent: false,
    run: async ({ id }, context) => {
      const accounts = credentialStore(context, context.accounts, what);
      if (!(await end(accounts, id, revocableBy(context)))) {
        throw new CommandError("not_found", `You have no ${one} with the ID ${id}.`);
      }
      return { result: { id } };
    },
  });
}
