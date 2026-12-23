// Where a person is signed in (concept/access.md#sign-ins-and-connected-apps): each browser, and
// each computer whose dipper CLI signed in. Admins see and end everyone's. A sign-in's ID names it
// and signs nobody in; its token never leaves sign-in's database.
import Type from "typebox";
import { SessionInfo } from "../access/accounts.ts";
import { defineCommand } from "../command.ts";
import { credentialStore, endingCommand, OWN_OR_EVERYONE, ownerOf } from "./sign-in-store.ts";

const SIGN_INS = "sign-ins";

export const sessionList = defineCommand({
  name: "session.list",
  webSession: true,
  description:
    "Lists where you are signed in to Dipper, in browsers and the CLI, or where everyone is for an admin: each device, when it signed in, when it was last used, and which one this call came from. Never the credential itself.",
  input: OWN_OR_EVERYONE,
  output: Type.Array(SessionInfo),
  effects: "read",
  role: "viewer",
  mcp: false,
  agent: false,
  run: async ({ everyone = false }, context) => {
    const owner = ownerOf(context, everyone, SIGN_INS);
    const accounts = credentialStore(context, context.accounts, SIGN_INS);
    const [sessions, current] = await Promise.all([
      accounts.sessions(owner),
      context.currentSession?.(),
    ]);
    return {
      result: sessions.map((session) => ({ ...session, current: session.id === current })),
    };
  },
});

export const sessionRevoke = endingCommand({
  group: "session",
  description:
    "Signs you out of one browser or CLI, or anyone for an admin. It stops working at once, and the person can sign in again. To keep someone out, take them off access.yaml with access.edit.",
  what: SIGN_INS,
  one: "sign-in",
  end: async (accounts, id, owner) => accounts.endSession(id, owner),
});
