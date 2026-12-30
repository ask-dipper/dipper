import Type from "typebox";
import { openApp } from "../apps/files.ts";
import { linkOpenedApp } from "../apps/subjects.ts";
import { InputValues, inputValues } from "../apps/inputs.ts";
import { ExportedFile, AppId, Name, type App } from "@dipper/contracts";
import { appCaptureTarget, checkPlaced, fileTarget } from "../apps/capture-target.ts";
import { defineCommand } from "../command.ts";
import { InHub, inputsIn } from "../hubs/app-inputs.ts";
import { CommandError } from "../errors.ts";
import { capturePage } from "../apps/render.ts";

const TYPES = { pdf: "application/pdf", png: "image/png" } as const;

export const exportApp = defineCommand({
  name: "export.app",
  description:
    "Renders an app with the person's access and input values, as a PDF of the whole app or a PNG of the app or one component. The result holds the file's name, type, and bytes in base64.",
  input: Type.Object(
    {
      app: AppId,
      inputs: Type.Optional(InputValues),
      hub: InHub,
      format: Type.Enum(["pdf", "png"]),
      component: Type.Optional(Name),
    },
    { additionalProperties: false },
  ),
  output: ExportedFile,
  effects: "read",
  role: "viewer",
  mcp: false,
  // A file is for a person to download, and a chat answer has its own Download button.
  agent: false,
  run: async (input, context) => {
    const app = await openApp(context, input.app);
    const inputs = await inputsIn(context, app, input);
    // Checked here so a bad value fails now, not as an error drawn inside the page.
    inputValues(app, inputs, context.weekStart);
    const { format, component } = input;
    checkComponent(app, format, component);
    await linkOpenedApp(context, app, "published");
    const capture = context.capture ?? capturePage;
    const bytes = await capture({
      ...fileTarget(appCaptureTarget(app, inputs, context, NO_DOWNLOADS), app, component),
      ...(context.signal === undefined ? {} : { signal: context.signal }),
      format,
      component,
    });
    const name = component === undefined ? app.id : `${app.id}-${component}`;
    return {
      result: {
        filename: `${name}.${format}`,
        type: TYPES[format],
        base64: bytes.toString("base64"),
      },
    };
  },
});

function checkComponent(app: App, format: "pdf" | "png", component: string | undefined): void {
  if (component === undefined) {
    return;
  }
  if (format === "pdf") {
    throw new CommandError(
      "invalid_input",
      "A PDF holds the whole app. Leave out component, or ask for a PNG.",
    );
  }
  checkPlaced(app, component);
}

const NO_DOWNLOADS =
  "PDF and PNG downloads need Dipper's web server on this machine (DIPPER_WEB_URL), so they don't work here yet.";
