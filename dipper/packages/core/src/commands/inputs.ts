import Type from "typebox";
import { OptionsResult, AppId, Name } from "@dipper/contracts";
import { defineCommand } from "../command.ts";
import { loadQuery } from "../cube/client.ts";
import { requestFor } from "../query/request.ts";
import { appToRead, FromDraft, PublishedCubes } from "../apps/drafts/draft.ts";
import { contextToRead } from "./app-cube-drafts.ts";
import { CommandError } from "../errors.ts";

/** A select over a dimension offers at most this many values. */
const MAX_OPTIONS = 1000;

export const inputOptions = defineCommand({
  name: "input.options",
  description:
    "Lists the options of an app's select input: its own list, or the values of its dimension that the person's groups can see, sorted.",
  input: Type.Object(
    { app: AppId, input: Name, draft: FromDraft, publishedCubes: PublishedCubes },
    { additionalProperties: false },
  ),
  output: OptionsResult,
  effects: "read",
  mcp: "analyst",
  thread: true,
  role: "viewer",
  run: async (request, live) => {
    const app = await appToRead(live, request.app, request.draft);
    const input = app.inputs?.[request.input];
    if (input?.type !== "select") {
      throw new CommandError(
        "invalid_input",
        `Input ${request.input} of app ${app.id} isn't a select.`,
      );
    }
    if (Array.isArray(input.options)) {
      return { result: { options: input.options } };
    }
    const context = await contextToRead(live, app, request);
    const { dimension } = input.options;
    const { rows } = await loadQuery(
      context.cube,
      requestFor(context, {
        dimensions: [dimension],
        order: [[dimension, "asc"]],
        limit: MAX_OPTIONS,
      }),
    );
    const options = rows.flatMap((row) => {
      const value = row[dimension];
      return value === null || value === undefined ? [] : [String(value)];
    });
    return { result: { options } };
  },
});
