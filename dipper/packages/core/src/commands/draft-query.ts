// draft.query: runs a normal Cube query (dimensions, dates, filters, segments, order, limit, sql)
// over open Cube-model drafts in an isolated draft overlay, with full caller group/PII enforcement.
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { QueryInput, QueryResult } from "../cube/schema.ts";
import { withSavedDraft } from "../model/cube-draft.ts";
import { runQuery } from "../query/run.ts";
import { DraftRef, overlayOf, SelectedDraft } from "./draft-overlay.ts";
import { FOR_WAREHOUSE_READERS, READERS_ONLY } from "./roles.ts";

export const draftQuery = defineCommand({
  name: "draft.query",
  description: `Runs a Cube query against open Cube-model drafts in an isolated overlay, without publishing anything. ${READERS_ONLY} Someone with only the scope reads the metrics they drafted. Supports dimensions, timeDimensions, filters, segments, order, limit, total, and sql so you can split or slice a drafted metric, dimension, segment, cube, view, or access policy (even on a cube with no counting date). Omit drafts to overlay every open Cube draft, or pass drafts to scope which ones apply (open member dependencies are pulled in automatically). Results follow the caller's groups and scopes.`,
  input: Type.Object(
    {
      ...QueryInput.properties,
      drafts: Type.Optional(
        Type.Array(SelectedDraft, {
          minItems: 1,
          maxItems: 50,
          description:
            "Optional list of open Cube drafts to overlay. Omitted overlays every open Cube draft.",
        }),
      ),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({
    ...QueryResult.properties,
    drafts: Type.Array(DraftRef, { description: "The open drafts overlaid for this query." }),
  }),
  effects: "read",
  ...FOR_WAREHOUSE_READERS,
  example: {
    measures: ["orders.repeat_rate"],
    dimensions: ["orders.first_order_month"],
    limit: 20,
  },
  run: async ({ drafts: requested, ...query }, context) => {
    const overlay = await overlayOf(context, requested);
    const files = [...overlay.edits].map(([file, text]) => ({ file, text }));
    return withSavedDraft(context, files, async (cube) => {
      const { result, asOf } = await runQuery(
        query,
        { ...context, cube },
        undefined,
        overlay.edits,
      );
      return { result: { ...result, drafts: overlay.drafts }, asOf };
    });
  },
});
