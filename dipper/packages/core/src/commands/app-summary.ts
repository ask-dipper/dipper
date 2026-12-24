import { AppId, Name } from "@dipper/contracts";
import Type from "typebox";
import { FromDraft } from "../apps/drafts/draft.ts";
import { InputValues } from "../apps/inputs.ts";
import { dynamicResult } from "../apps/dynamic-result.ts";
import { DynamicSummaryResult } from "../apps/summary-result.ts";
import { defineCommand } from "../command.ts";

const target = {
  app: AppId,
  component: Name,
  inputs: Type.Optional(InputValues),
  draft: FromDraft,
};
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
  run: async (input, context) => ({ result: await dynamicResult(context, input, "saved") }),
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
    result: await dynamicResult(context, input, input.refresh === true ? "refresh" : "open"),
  }),
});
