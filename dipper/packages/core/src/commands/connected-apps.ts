// Connected apps (concept/access.md#sign-ins-and-connected-apps): the apps a person allowed to act as
// them, such as Claude or ChatGPT, and ending one's access. Admins see and end everyone's. Agents
// don't get these, so an app can't learn of the person's others or end them.
import Type from "typebox";
import { ConnectionInfo } from "../access/accounts.ts";
import { defineCommand } from "../command.ts";
import { credentialStore, endingCommand, OWN_OR_EVERYONE, ownerOf } from "./sign-in-store.ts";

const APPS = "connected apps";

export const connectedAppList = defineCommand({
  name: "connected_app.list",
  webSession: true,
  description:
    "Lists the apps you let act as you, such as Claude or ChatGPT, or everyone's for an admin: each one's name and website, what it may do, when you allowed it, and when it last renewed its access.",
  input: OWN_OR_EVERYONE,
  output: Type.Array(ConnectionInfo),
  effects: "read",
  role: "viewer",
  mcp: false,
  agent: false,
  run: async ({ everyone = false }, context) => {
    const owner = ownerOf(context, everyone, APPS);
    return { result: await credentialStore(context, context.accounts, APPS).connections(owner) };
  },
});

export const connectedAppRevoke = endingCommand({
  group: "connected_app",
  description:
    "Disconnects an app that acts as you, or as anyone for an admin. Every token it holds stops working at once, and it must ask the person again to reconnect. An app connected on several devices is disconnected on all of them.",
  what: APPS,
  one: "connected app",
  end: async (accounts, id, owner) => accounts.disconnect(id, owner),
});
