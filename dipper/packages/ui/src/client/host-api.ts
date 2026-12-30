// The commands a view in a chat runs. It has no server of its own to call, so it asks its host,
// such as Claude.ai, to call Dipper's MCP tools. Every reply is checked against a schema.
import {
  CalendarResult,
  Event,
  OptionsResult,
  QueryInput,
  ThemeResult,
} from "@dipper/core/browser";
import Type, { type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import type { Api, AppApi } from "./api.ts";
import { datasetAnswer, datasetInput, type DatasetAnswer } from "./data-reads.ts";
import { ApiError, parsed } from "./response.ts";

/** An MCP Apps host, such as Claude.ai, that calls Dipper's MCP tools for a view in a chat. */
export interface Host {
  readonly callServerTool: (
    params: { name: string; arguments: Record<string, unknown> },
    options?: { readonly signal: AbortSignal },
  ) => Promise<unknown>;
}

const ToolError = Type.Object({
  isError: Type.Literal(true),
  content: Type.Tuple([Type.Object({ text: Type.String() })]),
});
/** A data result also says the time its data is complete up to, or null when that isn't known. */
const ToolResult = Type.Object({
  structuredContent: Type.Object({
    result: Type.Unknown(),
    asOf: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  }),
});

/** The query tool sends the view only the parts of its input that describe the period and filters. */
const QueryContext = Type.Object({
  timeDimensions: QueryInput.properties.timeDimensions,
  filters: QueryInput.properties.filters,
  segments: QueryInput.properties.segments,
  limit: QueryInput.properties.limit,
  hasSql: Type.Optional(Type.Boolean()),
});
export type QueryContext = Static<typeof QueryContext>;

const ToolContext = Type.Object({ _meta: Type.Object({ queryContext: QueryContext }) });

/** A tool's result, and for a data result the time its data is complete up to. */
export interface ToolAnswer {
  readonly result: unknown;
  readonly asOf?: string | null;
  readonly queryContext?: QueryContext;
}

/**
 * The result in a reply from one of Dipper's MCP tools, with its asOf when it sends one. Throws
 * an ApiError with the command's message, which the tool's error puts after its code, as in
 * "not_found: There is no app x."
 */
export function toolAnswer(reply: unknown): ToolAnswer {
  if (Value.Check(ToolError, reply)) {
    const [, code, message] = /^(?:([a-z_]+): )?(.*)$/s.exec(reply.content[0].text) ?? [];
    throw new ApiError(message ?? "", { code });
  }
  const { result, asOf } = parsed(ToolResult, reply).structuredContent;
  // Hosts that omit view metadata can still draw the result.
  return {
    result,
    ...(asOf === undefined ? {} : { asOf }),
    ...(Value.Check(ToolContext, reply) ? { queryContext: reply._meta.queryContext } : {}),
  };
}

/** The commands a view in a chat runs, through the host's MCP tools. */
export function hostApi(host: Host): AppApi & Pick<Api, "theme" | "calendar"> {
  const answer = async (name: string, args: object, signal?: AbortSignal) => {
    signal?.throwIfAborted();
    const reply = await host.callServerTool(
      { name, arguments: { ...args } },
      signal === undefined ? undefined : { signal },
    );
    signal?.throwIfAborted();
    return toolAnswer(reply);
  };
  const call = async <T extends TSchema>(name: string, args: object, schema: T) =>
    parsed(schema, (await answer(name, args)).result);
  const read = async <T extends TSchema>(command: string, input: object, schema: T) =>
    call("run_read_command", { command, input }, schema);
  return {
    theme: async () => read("theme.get", {}, ThemeResult),
    calendar: async () => read("calendar.get", {}, CalendarResult),
    runDataset: async (app, dataset, inputs, options): Promise<DatasetAnswer> => {
      const input = datasetInput(app, dataset, inputs, options);
      return datasetAnswer(
        await answer("run_read_command", { command: "dataset.run", input }, options?.signal),
      );
    },
    options: async (app, input, asked) =>
      read(
        "input.options",
        { app, input, ...(asked?.search === undefined ? {} : { search: asked.search }) },
        OptionsResult,
      ),
    listEvents: async (range) => read("event.list", range, Type.Array(Event)),
  };
}
