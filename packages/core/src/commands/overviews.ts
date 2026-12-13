import { defineCommand } from "../command.ts";
import { noteContext } from "../notes/objects.ts";
import { overview } from "../notes/overview.ts";
import { Overview, OverviewTarget } from "../notes/overview-schema.ts";
export const overviewsCommands = [
  defineCommand({
    name: "note.overview",
    description:
      "Shows the source-linked definition, dependencies, changes, decisions and assumptions for an accessible object. Uses no AI model or data query. Change the underlying source to correct the account. Never use stale or disputed claims as evidence.",
    input: OverviewTarget,
    output: Overview,
    effects: "read",
    role: "viewer",
    mcp: false,
    run: async ({ id }, ctx) => ({ result: overview(await noteContext(ctx, true), id) }),
  }),
];
