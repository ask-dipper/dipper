// view.screenshot (concept/chat.md#screenshots): a picture of an app, or one of its components, for
// the in-app agent to look at, drawn as the person sees it with their access and input values. The
// agent's tool sends the picture to its AI model as an image, and the chat shows it too.
import Type, { type Static } from "typebox";
import { readCustomPackage } from "../apps/custom/draft.ts";
import { openApp } from "../apps/files.ts";
import { InputValues, inputValues } from "../apps/inputs.ts";
import { Screenshot, AppId, Name } from "@dipper/contracts";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { capturePage, MAX_SCREENSHOT_BYTES } from "../apps/render.ts";
import { appCaptureTarget, checkPlaced, pageTarget } from "../apps/capture-target.ts";

const JPEG: Static<typeof Screenshot>["mimeType"] = "image/jpeg";

const NO_SCREENSHOTS =
  "Screenshots need Dipper's web server on this machine (DIPPER_WEB_URL), so they don't work here yet.";

export const viewScreenshot = defineCommand({
  name: "view.screenshot",
  description:
    "Takes a picture of a published app, a custom app draft (draft: true), or one dashboard component, as the person sees it: with their access and the input values given, at a laptop screen's width, in light mode. Use it to check what a chart or the layout actually draws, such as a missing line or an empty card. Pass the page context's input values to see what the person sees. You are sent the picture, and the chat shows it to the person.",
  input: Type.Object(
    {
      app: AppId,
      draft: Type.Optional(
        Type.Boolean({
          description: "Only for custom apps. Draw the current draft instead of the published app.",
        }),
      ),
      inputs: Type.Optional(InputValues),
      component: Type.Optional(Name),
    },
    { additionalProperties: false },
  ),
  output: Screenshot,
  effects: "read",
  role: "viewer",
  // A picture is for the in-app agent's AI model. People download PNGs with export.app.
  mcp: false,
  run: async (input, context) => {
    const app =
      input.draft === true
        ? (await readCustomPackage(context, input.app, true, [])).app
        : await openApp(context, input.app);
    const inputs = input.inputs ?? {};
    // Checked here so a bad value fails now, not as an error drawn inside the page.
    inputValues(app, inputs, context.weekStart);
    const { component } = input;
    if (component !== undefined) {
      checkPlaced(app, component);
    }
    const target =
      app.custom === undefined
        ? appCaptureTarget(app, inputs, context, NO_SCREENSHOTS)
        : pageTarget(
            app,
            new URLSearchParams({ customCapture: input.draft === true ? "draft" : "published" }),
            context,
            NO_SCREENSHOTS,
          );
    const capture = context.capture ?? capturePage;
    const bytes = await capture({
      ...target,
      ...(context.signal === undefined ? {} : { signal: context.signal }),
      format: "jpeg",
      component,
    });
    if (bytes.length > MAX_SCREENSHOT_BYTES) {
      throw new CommandError(
        "invalid_input",
        "The picture is too large to send to the AI model. Capture one component instead.",
      );
    }
    return {
      result: {
        app: app.id,
        ...(component === undefined ? {} : { component }),
        inputs,
        mimeType: JPEG,
        base64: bytes.toString("base64"),
      },
    };
  },
});
