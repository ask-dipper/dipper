import { AppId, Name } from "@dipper/contracts";
import Type from "typebox";
import { appToRead, FromDraft, PublishedCubes } from "../apps/drafts/draft.ts";
import { InputValues } from "../apps/inputs.ts";
import { dynamicResult } from "../apps/dynamic-result.ts";
import { DynamicSummaryResult } from "../apps/summary-result.ts";
import { defineCommand, type Context } from "../command.ts";
import { contextToRead } from "./app-cube-drafts.ts";

const target = {
  app: AppId,
  component: Name,
  inputs: Type.Optional(InputValues),
  draft: FromDraft,
  publishedCubes: PublishedCubes,
};

/** A draft's summary reads what its cards do, which may be cubes nobody has published. */
const reading = async (
  context: Context,
  input: { readonly app: string; readonly draft?: boolean; readonly publishedCubes?: boolean },
): Promise<Context> =>
  input.draft === true && input.publishedCubes !== true
    ? contextToRead(context, await appToRead(context, input.app, true), input)
    : context;

const common = {
  output: DynamicSummaryResult,
  role: "viewer",
  agent: false,
  mcp: false,
} as const;

export const appSummaryGet = defineCommand({
  ...common,
  name: "app.summary.get",
  description:
    "Reads the last dynamic summary for this view of the app without asking an AI model. Returns no text if this view has not been summarized yet.",
  input: Type.Object(target, { additionalProperties: false }),
  effects: "read",
  run: async (input, context) => ({
    result: await dynamicResult(await reading(context, input), input, "saved"),
  }),
});

export const appSummary = defineCommand({
  ...common,
  name: "app.summary",
  description:
    "Shows a dynamic summary, asking the workspace's fast AI model for Markdown when the summary is missing or due. Refresh requests a new answer now. Generation needs the running web server and counts toward the monthly AI limit.",
  input: Type.Object(
    { ...target, refresh: Type.Optional(Type.Boolean()) },
    { additionalProperties: false },
  ),
  effects: "write",
  run: async (input, context) => ({
    result: await dynamicResult(
      await reading(context, input),
      input,
      input.refresh === true ? "refresh" : "open",
    ),
  }),
});
