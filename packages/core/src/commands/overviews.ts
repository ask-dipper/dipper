import { defineCommand } from "../command.ts";
import { noteContext } from "../notes/objects.ts";
import { overview } from "../notes/overview.ts";
import { wording } from "../notes/wording.ts";
import { Overview, OverviewTarget, Reword, Wording } from "../notes/overview-schema.ts";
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
    run: async ({ id }, ctx) => {
      const facts = overview(await noteContext(ctx, true), id);
      const model = ctx.models?.overview;
      return { result: model === undefined ? facts : { ...facts, wordingModel: model } };
    },
  }),
  defineCommand({
    name: "note.wording",
    description:
      "Requests optional wording for a factual overview with the configured cheaper AI model. Only on an explicit request. Counts toward monthly use. Present it alongside the original sources and stale labels. Never try another model if unavailable.",
    input: Reword,
    output: Wording,
    effects: "write",
    role: "viewer",
    mcp: false,
    run: async (target, ctx) => ({ result: await wording(ctx, target) }),
  }),
];
