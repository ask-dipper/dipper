import Type from "typebox";
import { openApp } from "../apps/files.ts";
import { linkOpenedApp } from "../apps/subjects.ts";
import { InputValues, inputValues } from "../apps/inputs.ts";
import {
  ExportedFile,
  AppId,
  Name,
  SlideId,
  type App,
  type Slides,
  type SlideResults,
} from "@dipper/contracts";
import { appCaptureTarget, checkPlaced, fileTarget } from "../apps/capture-target.ts";
import { buildSlidesPptx, type DeckReads } from "../apps/pptx/deck.ts";
import { runDataset } from "../apps/run.ts";
import { slideImages } from "../apps/slides-images.ts";
import { defineCommand, type Context } from "../command.ts";
import { InHub, inputsIn } from "../hubs/app-inputs.ts";
import { readClientConfig } from "../client-config/file.ts";
import { CommandError } from "../errors.ts";
import { loadTheme } from "../theme/load.ts";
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
        await deckReads(context, { app, slides: app.slides, inputs }),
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

/** What the file says in place of numbers the person may not see, as their page does. */
const RESTRICTED = "Restricted";

/**
 * What the deck is drawn from, as the person may see it. Numbers that are restricted for them leave
 * a mark in their place, and any other failure stops the export, so no file is quietly incomplete.
 */
async function deckReads(
  context: Context,
  {
    app,
    slides,
    inputs,
  }: {
    readonly app: App;
    readonly slides: Slides;
    readonly inputs: Readonly<Record<string, unknown>>;
  },
): Promise<DeckReads> {
  const { theme: file } = await readClientConfig(context.repoDir);
  const [{ palette, slotMap }, images, read] = await Promise.all([
    loadTheme(context.repoDir, file),
    slideImages(context, app.id, slides),
    Promise.all(
      Object.keys(app.datasets ?? {}).map(async (dataset) => {
        try {
          const request = { app, dataset, inputs, draft: undefined };
          return { dataset, result: await runDataset(context, request) };
        } catch (error) {
          if (error instanceof CommandError && error.code === "restricted") {
            return { dataset };
          }
          throw error;
        }
      }),
    ),
  ]);
  const results: SlideResults = Object.fromEntries(
    read.flatMap(({ dataset, result }) => (result === undefined ? [] : [[dataset, result]])),
  );
  const problems = Object.fromEntries(
    read.flatMap(({ dataset, result }) => (result === undefined ? [[dataset, RESTRICTED]] : [])),
  );
  return { results, problems, datasets: app.datasets, images, palette, slotMap };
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
