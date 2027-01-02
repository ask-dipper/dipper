// version.list and version.restore: the earlier versions of an app, a metric, or a hub, from the
// client repo's git history (concept/edit-lifecycle.md#history-and-restore).
import Type, { type TSchema } from "typebox";
import { Value } from "typebox/value";
import { PublishedVersion, SeenVersion } from "../apps/drafts/schema.ts";
import { hasRole } from "../access/access.ts";
import { defineCommand } from "../command.ts";
import type { VersionKind } from "../drafts/version-kind.ts";
import { CommandError } from "../errors.ts";
import { strict } from "../strict.ts";
import { appVersionKind } from "./app-publish.ts";
import { hubVersionKind } from "./hubs.ts";
import { metricVersionKind } from "./metric-history.ts";

const KINDS = { app: appVersionKind, metric: metricVersionKind, hub: hubVersionKind } as const;

const Named = {
  kind: Type.Enum(["app", "metric", "hub"] as const),
  name: Type.String({
    description: "The app's or hub's id, or the metric's name in queries, such as orders.count.",
  }),
};

function kindOf({ kind, name }: { kind: keyof typeof KINDS; name: string }): VersionKind {
  const found: VersionKind = KINDS[kind];
  const fits: boolean = Value.Check(found.name, name);
  if (!fits) {
    throw new CommandError("invalid_input", `${name} isn't a name ${found.noun}s go by.`);
  }
  return found;
}

/** What each kind's restore returns, as one schema. */
const Restored: TSchema = Type.Union(Object.values(KINDS).map(({ output }) => output));

const versionList = defineCommand({
  name: "version.list",
  description:
    "Lists each published version of an app, a metric, or a hub, newest first: its commit, who published it, when, and what changed. A metric's leaves out commits that changed only other metrics, and stops where the metric was added, renamed or moved to another file. A hub's works after it was removed, for editors, and shows only versions whose apps they can open. Empty where the client repo keeps no history.",
  input: Type.Object(Named, strict),
  output: Type.Array(PublishedVersion),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  example: { kind: "metric", name: "orders.count" },
  run: async (input, context) => ({ result: await kindOf(input).list(context, input.name) }),
});

const versionRestore = defineCommand({
  name: "version.restore",
  description:
    "Brings back an earlier version from version.list. An app's or a metric's goes into its draft, to review and publish like any other change, while who owns, sees or locks it stays as it is now. A slide deck's is saved over it at once, as a new version, so restoring the one before puts it back. If the draft already has changes, it is refused unless replace is true, which discards them. A metric's version that no longer fits the model is refused with why, and only the people who may draft a metric can restore one. A hub's brings back a removed hub straight away, and is refused when a hub with that id exists. Any editor who can see the app or the hub's apps can, unless the app is locked.",
  guidance:
    "Read version.list first. Ask before restoring a hub, or before replacing a draft's changes.",
  input: Type.Object(
    {
      ...Named,
      commit: Type.String({
        pattern: "^[0-9a-f]{7,40}$",
        description: "A commit from version.list. A hub needs all 40 characters.",
      }),
      replace: Type.Optional(
        Type.Boolean({ description: "True discards the draft's changes first." }),
      ),
      version: SeenVersion,
    },
    strict,
  ),
  output: Restored,
  effects: "write",
  mcp: "analyst",
  draft: true,
  role: "editor",
  orAppEdit: true,
  example: { kind: "metric", name: "orders.count", commit: "3f2a91c" },
  run: async (input, context) => {
    if (input.kind !== appVersionKind.noun && !hasRole(context.person, "editor")) {
      throw new CommandError("forbidden", "Restoring this needs the editor role or higher.");
    }
    const kind = kindOf(input);
    return { result: await kind.restore(context, { ...input, replace: input.replace === true }) };
  },
});

export const versionCommands = [versionList, versionRestore];
