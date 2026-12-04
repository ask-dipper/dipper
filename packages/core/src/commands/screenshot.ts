// view.screenshot (concept/chat.md#screenshots): a picture of an app, or one of its components, for
// the in-app agent to look at, drawn as the person sees it with their access and input values. The
// agent's tool sends the picture to its AI model as an image, and the chat shows it too.
import Type, { type Static } from "typebox";
import { openApp } from "../apps/files.ts";
import { InputValues, inputValues } from "../apps/inputs.ts";
import { Screenshot } from "../apps/result.ts";
import { AppId, Name } from "../apps/schema.ts";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { capturePage } from "../apps/render.ts";
import { appPageUrl, checkPlaced } from "./export.ts";

/** The largest picture the AI model is sent, in bytes, as for an image a person pastes. */
export const MAX_SCREENSHOT_BYTES = 1_500_000;

const JPEG: Static<typeof Screenshot>["mimeType"] = "image/jpeg";

const NO_SCREENSHOTS =
  "Screenshots need Dipper's web server on this machine (DIPPER_WEB_URL), so they don't work here yet.";

export const viewScreenshot = defineCommand({
  name: "view.screenshot",
  description:
    "Takes a picture of a published app, or one of its components, as the person sees it: with their access and the input values given, at a laptop screen's width, in light mode. Use it to check what a chart or the layout actually draws, such as a missing line or an empty card. Pass the page context's input values to see what the person sees. You are sent the picture, and the chat shows it to the person.",
  input: Type.Object(
    {
      app: AppId,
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
    const app = await openApp(context, input.app);
    const inputs = input.inputs ?? {};
    // Checked here so a bad value fails now, not as an error drawn inside the page.
    inputValues(app, inputs, context.weekStart);
    const { component } = input;
    if (component !== undefined) {
      checkPlaced(app, component);
    }
    const capture = context.capture ?? capturePage;
    const bytes = await capture({
      url: appPageUrl(app, inputs, context, NO_SCREENSHOTS),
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
