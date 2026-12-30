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
} as const;

export const appSummaryGet = defineCommand({
  ...common,
  name: "app.summary.get",
  description:
    "Reads the last dynamic summary for this view of the app without asking an AI model. Returns no text if this view has not been summarized yet.",
  guidance:
    "Another AI model wrote the text from the app's cards. Quote it as the app's summary, and check a number that matters with dataset.run.",
  example: { app: "weekly-sales", component: "week_in_brief" },
  input: Type.Object(target, { additionalProperties: false }),
  effects: "read",
  mcp: "analyst",
  run: async (input, context) => ({
    result: await dynamicResult(await reading(context, input), input, "saved"),
  }),
});

export const appSummary = defineCommand({
  ...common,
  name: "app.summary",
  description:
    "Shows a dynamic summary, asking the workspace's fast AI model for Markdown when the summary is missing or due. Refresh requests a new answer now. Generation needs the running web server and counts toward the monthly AI limit.",
  guidance:
    "To send a summary on a schedule, or each time new data comes in, give routine.create the task command:app.summary with the app and component: its text goes to the person's Inbox or email, with no chat.",
  example: { app: "weekly-sales", component: "week_in_brief" },
  input: Type.Object(
    { ...target, refresh: Type.Optional(Type.Boolean()) },
    { additionalProperties: false },
  ),
  // It changes nothing but the saved text, and spends money, so whoever may only read can't use it.
  effects: "write",
  unasked: true,
  mcp: false,
  run: async (input, context) => ({
    result: await dynamicResult(
      await reading(context, input),
      input,
      input.refresh === true ? "refresh" : "open",
    ),
  }),
});
