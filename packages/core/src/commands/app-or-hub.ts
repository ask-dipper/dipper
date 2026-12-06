// What the commands an app and a hub share word for word are built from: the input that names
// one by its own key, `app` or `hub`, and the command that lists its published versions.
import Type, { type TObject, type TProperties } from "typebox";
import { AppId } from "@dipper/contracts";
import { defineCommand, type Command, type Context } from "../command.ts";
import { PublishedVersion } from "../apps/drafts/schema.ts";
import { HubId } from "../hubs/schema.ts";
import { fileLog } from "../repo/git.ts";
import { strict } from "../strict.ts";

export type Noun = "app" | "hub";

/** Each with its article. */
const A = { app: "an app", hub: "a hub" } as const;

/** The input that names an app or a hub, such as { app: "weekly-sales" }, with what else it takes. */
function named<P extends TProperties>(
  noun: Noun,
  more: P,
): TObject<{ app: typeof AppId } & P> | TObject<{ hub: typeof HubId } & P> {
  return noun === "app"
    ? Type.Object({ app: AppId, ...more }, strict)
    : Type.Object({ hub: HubId, ...more }, strict);
}

/** The id such an input names. */
export function idOf(input: { readonly app: string } | { readonly hub: string }): string {
  return "app" in input ? input.app : input.hub;
}

/**
 * app.history or hub.history. `fileOf` gives the thing's file in the client repo, and throws
 * unless the person can see the thing.
 */
export function historyCommand(
  noun: Noun,
  fileOf: (context: Context, id: string) => Promise<string>,
): Command {
  return defineCommand({
    name: `${noun}.history`,
    description: `Lists each published version of ${A[noun]}, newest first: its commit, who published it, when, and the message made from its changes. Empty where the client repo keeps no history.`,
    input: named(noun, {}),
    output: Type.Array(PublishedVersion),
    effects: "read",
    role: "viewer",
    run: async (given, context) => ({
      result: await fileLog(context.repoDir, await fileOf(context, idOf(given))),
    }),
  });
}
