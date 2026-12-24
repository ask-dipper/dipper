// app.check (concept/agent-runtime.md#checking-an-edit): what each component of an app would show,
// so whoever changed the app sees a component that stopped drawing, and how its numbers are written.
import Type from "typebox";
import { AppCheck, Expected } from "../apps/check-result.ts";
import { drawComponents } from "../apps/drawn.ts";
import { InputValues } from "../apps/inputs.ts";
import { AppId, Name } from "@dipper/contracts";
import { defineCommand } from "../command.ts";
import { appWithCode, FromDraft } from "../apps/drafts/draft.ts";

export const appCheck = defineCommand({
  name: "app.check",
  description:
    "Says what each component of an app shows, without opening the page: whether it drew, came back empty, or failed and why, with its first rows written as the page writes them. Run it with draft: true after changing an app. To verify KPI or driver tree numbers, pass expected totals from an independent calculation and the same inputs. Drawing a component does not verify its numbers.",
  input: Type.Object(
    {
      app: AppId,
      components: Type.Optional(
        Type.Array(Name, {
          minItems: 1,
          description: "The ids of the components to check. All of them when left out.",
        }),
      ),
      expected: Type.Optional(
        Type.Array(Expected, {
          minItems: 1,
          description:
            "Independent unrounded values to check against numeric KPIs or visible driver nodes, including comparison when displayed. Use the same dates, time zone and filters.",
        }),
      ),
      inputs: Type.Optional(InputValues),
      draft: FromDraft,
    },
    { additionalProperties: false },
  ),
  output: AppCheck,
  effects: "read",
  role: "viewer",
  run: async (input, context) => {
    const { app, files } = await appWithCode(context, input.app, input.draft);
    const request = {
      app,
      files,
      inputs: input.inputs ?? {},
      components: input.components,
      expected: input.expected,
    };
    return { result: await drawComponents(context, request) };
  },
});
