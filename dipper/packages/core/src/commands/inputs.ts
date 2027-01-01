import Type from "typebox";
import { OptionsResult, AppId, Name } from "@dipper/contracts";
import { defineCommand, type Context } from "../command.ts";
import { loadQuery } from "../cube/client.ts";
import { visibleMeta } from "../cube/request.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { requestFor } from "../query/request.ts";
import { appToRead, FromDraft, PublishedCubes } from "../apps/drafts/draft.ts";
import { contextToRead } from "./app-cube-drafts.ts";
import { CommandError } from "../errors.ts";

/** A select over a dimension offers at most this many values at once. */
const MAX_OPTIONS = 1000;

const has = (search: string) => {
  const wanted = search.toLowerCase();
  return (option: string): boolean => option.toLowerCase().includes(wanted);
};

/**
 * The dimension's values that hold the text, or undefined when none can. A warehouse can't look for
 * text inside a number, so a number is matched whole.
 */
async function searchFilters(
  context: Context,
  dimension: string,
  search: string | undefined,
): Promise<Pick<CubeQuery, "filters"> | undefined> {
  if (search === undefined) {
    return {};
  }
  const { cubes } = await visibleMeta(context);
  const found = cubes
    .flatMap(({ dimensions }) => dimensions)
    .find(({ name }) => name === dimension);
  if (found?.type !== "number") {
    return { filters: [{ member: dimension, operator: "contains", values: [search] }] };
  }
  const number = Number(search);
  return Number.isFinite(number)
    ? { filters: [{ member: dimension, operator: "equals", values: [String(number)] }] }
    : undefined;
}

export const inputOptions = defineCommand({
  name: "input.options",
  description:
    "Lists the options of an app's select input: its own list, or the values of its dimension that the person's groups can see, sorted. Gives the first 1,000, and says when there are more: search finds the rest.",
  input: Type.Object(
    {
      app: AppId,
      input: Name,
      search: Type.Optional(
        Type.String({
          minLength: 1,
          maxLength: 200,
          description:
            "Only the options that contain this text, in any letter case. A number is matched whole.",
        }),
      ),
      draft: FromDraft,
      publishedCubes: PublishedCubes,
    },
    { additionalProperties: false },
  ),
  output: OptionsResult,
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (request, live) => {
    const { search } = request;
    const app = await appToRead(live, request.app, request.draft);
    const input = app.inputs?.[request.input];
    if (input === undefined) {
      const names = Object.keys(app.inputs ?? {});
      throw new CommandError(
        "not_found",
        `App ${app.id} has no input ${request.input}. ${names.length === 0 ? "It has no inputs." : `Its inputs are ${names.join(", ")}.`}`,
      );
    }
    if (input.type !== "select") {
      throw new CommandError(
        "invalid_input",
        `Input ${request.input} of app ${app.id} isn't a select.`,
      );
    }
    if (Array.isArray(input.options)) {
      const { options } = input;
      return { result: { options: search === undefined ? options : options.filter(has(search)) } };
    }
    const context = await contextToRead(live, app, request);
    const { dimension } = input.options;
    const filters = await searchFilters(context, dimension, search);
    if (filters === undefined) {
      return { result: { options: [] } };
    }
    const { rows, truncated } = await loadQuery(
      context.cube,
      requestFor(context, {
        dimensions: [dimension],
        order: [[dimension, "asc"]],
        ...filters,
      }),
      { most: MAX_OPTIONS },
    );
    const options = rows.flatMap((row) => {
      const value = row[dimension];
      return value === null || value === undefined ? [] : [String(value)];
    });
    return { result: { options, ...(truncated ? { truncated } : {}) } };
  },
});
