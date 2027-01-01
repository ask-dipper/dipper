// app.check (concept/agent-runtime.md#checking-an-edit): what each component of an app would show,
// so whoever changed the app sees a component that stopped drawing, and how its numbers are written.
import Type from "typebox";
import { AppCheck, Expected, TreeSplit } from "../apps/check-result.ts";
import { drawComponents } from "../apps/drawn.ts";
import { InputValues } from "../apps/inputs.ts";
import { AppId, checkSlideDeck, Name, type App } from "@dipper/contracts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { InHub, inputsIn } from "../hubs/app-inputs.ts";
import { appWithCode, FromDraft } from "../apps/drafts/draft.ts";
import { overCubeDrafts } from "./app-cube-drafts.ts";

/**
 * The app to check. One never published is only a draft, so whoever can read that draft is told how
 * to check it. Anyone else hears that there is no such app, as of one that isn't there.
 */
async function appToCheck(context: Context, id: string, draft: boolean | undefined) {
  try {
    return await appWithCode(context, id, draft);
  } catch (error) {
    const missing = error instanceof CommandError && error.code === "not_found";
    if (missing && draft !== true && (await readsDraft(context, id))) {
      throw new CommandError(
        "not_found",
        `${id} isn't published yet. Pass draft: true to check its draft.`,
      );
    }
    throw error;
  }
}

/** Whether the person can read the app's draft, by opening it as draft: true does. */
async function readsDraft(context: Context, id: string): Promise<boolean> {
  try {
    await appWithCode(context, id, true);
    return true;
  } catch (error) {
    if (error instanceof CommandError) {
      return false;
    }
    throw error;
  }
}

/** What looks wrong on a deck's slides. Nothing for an app that isn't a deck. */
function slideIssues({ slides, datasets }: App): Pick<AppCheck, "slides"> {
  return slides === undefined
    ? {}
    : { slides: checkSlideDeck(slides, new Set(Object.keys(datasets ?? {}))).issues };
}

export const appCheck = defineCommand({
  name: "app.check",
  description:
    "Says what each component of an app shows, without opening the page: whether it drew, came back empty, or failed and why, with its first rows and a KPI's change written as the page writes them. On a slide deck it lists the layout problems on its slides. Run it with draft: true after changing an app. Check cubeDrafts for unpublished changes it used or skipped. To verify KPI or driver tree numbers, pass expected totals from an independent calculation and the same inputs. Drawing a component does not verify its numbers.",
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
      hub: InHub,
      detail: Type.Optional(
        Type.Boolean({
          description:
            "true adds what the page works out over the rows: every driver tree node's contribution and share with the waterfall, the level of each reference line, a scatter plot's trendline, and the rows and cells a table highlights. Name components with it, since it takes more words.",
        }),
      ),
      expand: Type.Optional(
        Type.Boolean({
          description: "true opens every collapsed branch of a driver tree, which reads more data.",
        }),
      ),
      splits: Type.Optional(
        Type.Array(TreeSplit, {
          minItems: 1,
          maxItems: 6,
          description:
            "Driver tree nodes to split by a dimension without changing the app, in order: the largest slices, ranked by their change, with the rest rolled into Other. Use it with detail.",
        }),
      ),
      draft: FromDraft,
    },
    { additionalProperties: false },
  ),
  output: AppCheck,
  example: { app: "revenue-tree", components: ["rev_tree"], detail: true, expand: true },
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (input, live) => {
    const { app, files } = await appToCheck(live, input.app, input.draft);
    const { context, ...preview } =
      input.draft === true ? await overCubeDrafts(live, app) : { context: live };
    const inputs = await inputsIn(context, app, input);
    const { components, expected, detail, expand, splits } = input;
    const { draft } = input;
    const request = {
      ...{ app, files, draft, inputs },
      ...{ components, expected, detail, expand, splits },
    };
    const checked = await drawComponents(context, request);
    return {
      result: {
        ...checked,
        ...slideIssues(app),
        ...preview,
        ...(input.hub === undefined ? {} : { inputs: { ...inputs } }),
      },
    };
  },
});
