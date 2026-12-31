import Type from "typebox";
import { openApp } from "../apps/files.ts";
import { linkOpenedApp } from "../apps/subjects.ts";
import { InputValues, inputValues } from "../apps/inputs.ts";
import {
  buildSlidesPptx,
  ExportedFile,
  AppId,
  Name,
  SlideId,
  slideTable,
  type App,
  type SlideTable,
} from "@dipper/contracts";
import { appCaptureTarget, checkPlaced, fileTarget } from "../apps/capture-target.ts";
import { runDataset } from "../apps/run.ts";
import { defineCommand, type Context } from "../command.ts";
import { InHub, inputsIn } from "../hubs/app-inputs.ts";
import { CommandError, ifRefused } from "../errors.ts";
import { capturePage } from "../apps/render.ts";

const TYPES = {
  pdf: "application/pdf",
  png: "image/png",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
} as const;

export const exportApp = defineCommand({
  name: "export.app",
  description:
    "Renders an app with the person's access and input values, as a PDF of the whole app, a PNG of the app, component, or slide, or a native PowerPoint (.pptx) for slide decks. The result holds the file's name, type, and bytes in base64.",
  input: Type.Object(
    {
      app: AppId,
      inputs: Type.Optional(InputValues),
      hub: InHub,
      format: Type.Enum(["pdf", "png", "pptx"]),
      component: Type.Optional(Name),
      slide: Type.Optional(SlideId),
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
    const { format, component, slide } = input;
    checkComponent(app, format, component);
    checkSlideTarget(app, format, slide);
    await linkOpenedApp(context, app, "published");
    if (format === "pptx") {
      if (app.slides === undefined) {
        throw new CommandError(
          "invalid_input",
          `App ${app.id} is not a slide deck. Export a dashboard as PDF or PNG instead.`,
        );
      }
      const bytes = buildSlidesPptx(
        app.slides,
        app.slides.frozen === undefined ? await slideTables(context, app, inputs) : {},
      );
      return {
        result: {
          filename: `${app.id}.pptx`,
          type: TYPES.pptx,
          base64: Buffer.from(bytes).toString("base64"),
        },
      };
    }
    const capture = context.capture ?? capturePage;
    const bytes = await capture({
      ...fileTarget(appCaptureTarget(app, inputs, context, NO_DOWNLOADS, slide), app, component),
      ...(context.signal === undefined ? {} : { signal: context.signal }),
      format,
      component,
    });
    const suffix = slide ?? component;
    const name = suffix === undefined ? app.id : `${app.id}-${suffix}`;
    return {
      result: {
        filename: `${name}.${format}`,
        type: TYPES[format],
        base64: bytes.toString("base64"),
      },
    };
  },
});

/** The deck's datasets as the person may read them. One that is restricted for them is left out. */
async function slideTables(
  context: Context,
  app: App,
  inputs: Readonly<Record<string, unknown>>,
): Promise<Record<string, SlideTable>> {
  const read = await Promise.all(
    Object.keys(app.datasets ?? {}).map(async (dataset) => {
      const result = await runDataset(context, { app, dataset, inputs, draft: undefined }).catch(
        ifRefused(undefined, "restricted"),
      );
      return result === undefined ? [] : [[dataset, slideTable(result.current.rows)] as const];
    }),
  );
  return Object.fromEntries(read.flat());
}

function checkComponent(
  app: App,
  format: "pdf" | "png" | "pptx",
  component: string | undefined,
): void {
  if (component === undefined) {
    return;
  }
  if (format !== "png") {
    throw new CommandError(
      "invalid_input",
      "A PDF or PowerPoint holds the whole app. Leave out component, or ask for a PNG.",
    );
  }
  checkPlaced(app, component);
}

function checkSlideTarget(
  app: App,
  format: "pdf" | "png" | "pptx",
  slide: string | undefined,
): void {
  if (slide === undefined) {
    return;
  }
  if (app.slides === undefined) {
    throw new CommandError("invalid_input", `App ${app.id} is not a slide deck.`);
  }
  if (format !== "png") {
    throw new CommandError(
      "invalid_input",
      "A slide deck PDF or PowerPoint holds every visible slide. Leave out slide, or ask for a PNG.",
    );
  }
  if (!app.slides.slides.some((item) => item.id === slide)) {
    throw new CommandError("not_found", `Slide deck ${app.id} has no slide ${slide}.`);
  }
}

const NO_DOWNLOADS =
  "PDF and PNG downloads need Dipper's web server on this machine (DIPPER_WEB_URL), so they don't work here yet.";
