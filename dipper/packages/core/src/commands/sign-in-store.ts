// The checks shared by the commands that read or end a person's own credentials: API tokens,
// connected apps, and sign-ins (concept/access.md#sign-ins-and-connected-apps).
import Type from "typebox";
import { RevokedAccess, type AccountStore } from "../access/accounts.ts";
import { defineCommand, type Command, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { needsWebServer } from "../kept.ts";
import { strict } from "../strict.ts";
import { signedIn } from "../surface.ts";

/** Why a command that reads or changes what sign-in keeps can't run here. */
export const needsSignIn = (context: Context, doing: string, what: string): CommandError =>
  needsWebServer(
    context,
    doing,
    `Nobody signs in to this Dipper, so it keeps no ${what}. Set DIPPER_AUTH_SECRET first.`,
  );

/**
 * The store, for someone signed in with write access. A personal token, an app, or a sign-in that
 * only reads never learns of the person's other credentials, or ends one.
 */
export function credentialStore<T>(context: Context, store: T | undefined, what: string): T {
  if (!signedIn(context.surface)) {
    throw new CommandError(
      "forbidden",
      `Only someone signed in to Dipper, or on its CLI, can see or change ${what}.`,
    );
  }
  if (store === undefined) {
    throw needsSignIn(context, `Seeing or changing ${what}`, what);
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
  readonly group: "connected_app" | "session";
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
