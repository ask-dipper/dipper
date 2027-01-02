// view.screenshot (concept/chat.md#screenshots): a picture of an app, or one of its components, for
// the in-app agent to look at, drawn as the person sees it with their access and input values. The
// agent's tool sends the picture to its AI model as an image, and the chat shows it too.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { pictureAfter, type Look } from "../chat/draft-picture.ts";
import { readCustomPackage } from "../apps/custom/draft.ts";
import { takeSteps } from "../apps/custom/interact.ts";
import { InteractionSteps } from "../apps/custom/interaction.ts";
import { openApp } from "../apps/files.ts";
import { InputValues, inputValues } from "../apps/inputs.ts";
import { offers } from "../surface.ts";
import { scratchTarget } from "./app-custom-scratch.ts";
import { draftQuery } from "./draft-query.ts";
import { appToRead } from "../apps/drafts/draft.ts";
import { Screenshot, AppId, Name, SlideId, type App } from "@dipper/contracts";
import { defineCommand, type Context } from "../command.ts";
import { failure, type Envelope } from "../calls/command.ts";
import { InHub, inputsIn } from "../hubs/app-inputs.ts";
import { CommandError } from "../errors.ts";
import { listed } from "../listed.ts";
import type { ScriptCall } from "../sandbox/protocol.ts";
import { capturePage, MAX_SCREENSHOT_BYTES, type Capture } from "../apps/render.ts";
import {
  appCaptureTarget,
  checkDeckFits,
  checkPlaced,
  checkSlide,
  pageTarget,
} from "../apps/capture-target.ts";

const JPEG: Static<typeof Screenshot>["mimeType"] = "image/jpeg";

const NO_SCREENSHOTS =
  "Screenshots need Dipper's web server on this machine (DIPPER_WEB_URL), so they don't work here yet.";

/**
 * The draft as its page draws it, read as its kind of app is: a custom app's package, or a
 * dashboard's layout. With no draft, the published app says which reader refuses.
 */
async function draftToDraw(context: Context, id: string): Promise<App> {
  const draft = (await context.drafts?.get(id))?.draft;
  const custom = draft === undefined ? (await openApp(context, id)).custom : draft.custom;
  return custom === undefined
    ? appToRead(context, id, true)
    : (await readCustomPackage(context, id, true, [])).app;
}

/** A dashboard's page, which draws the draft's layout and data when asked for the draft. */
function dashboardTarget(
  app: App,
  inputs: Readonly<Record<string, unknown>>,
  context: Context,
  draft: boolean,
  slide: string | undefined,
): ReturnType<typeof appCaptureTarget> {
  const target = appCaptureTarget(app, inputs, context, NO_SCREENSHOTS, slide);
  if (!draft) {
    return target;
  }
  const url = new URL(target.url);
  url.searchParams.set("summaryDraft", "1");
  // The browser draws as the same person, but it doesn't know the original connection's profile.
  if (!offers(context.surface, draftQuery)) {
    url.searchParams.set("publishedCubes", "1");
  }
  return { ...target, url: url.href };
}

/** What the capture does first, for steps that open what the picture is of. */
function stepsBefore(
  app: App,
  steps: Static<typeof InteractionSteps> | undefined,
): Pick<Capture, "before"> {
  if (steps === undefined) {
    return {};
  }
  if (app.custom === undefined) {
    throw new CommandError("invalid_input", "Only a custom app takes steps before its picture.");
  }
  return { before: async (page) => takeSteps(page, steps) };
}

/** The part of the app the picture is of is there, and small enough to picture. */
function checkPart(app: App, component: string | undefined, slide: string | undefined): void {
  if (component !== undefined) {
    checkPlaced(app, component);
  }
  if (slide === undefined) {
    checkDeckFits(app);
  } else {
    checkSlide(app, slide);
  }
}

export const viewScreenshot = defineCommand({
  name: "view.screenshot",
  description:
    "Takes a picture of a published app, an app's draft (draft: true), one dashboard component, or one slide of a deck, as the person sees it: with their access and the input values given, at a laptop screen's width, in light mode. Use it to check what a chart or the layout actually draws, such as a missing line or an empty card. Pass the page context's input values to see what the person sees. For a custom app, steps first click, fill, select and drag, as in app.custom.interact, to picture a dialog, menu or tab that isn't there when the app opens. Nothing they save is kept, and if one fails there is no picture. Returns the picture as an image (and in Dipper chat, shows it to the person too).",
  input: Type.Object(
    {
      app: AppId,
      draft: Type.Optional(
        Type.Boolean({
          description:
            "Draw the app's draft instead of the published app, to see a change before publishing it. Editors only.",
        }),
      ),
      inputs: Type.Optional(InputValues),
      hub: InHub,
      component: Type.Optional(Name),
      slide: Type.Optional({
        ...SlideId,
        description:
          "One slide of a deck, by its id, hidden or not. Left out, the picture holds every slide that isn't hidden.",
      }),
      steps: Type.Optional(InteractionSteps),
    },
    { additionalProperties: false },
  ),
  output: Screenshot,
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (input, context) => {
    const draft = input.draft === true;
    const app = draft ? await draftToDraw(context, input.app) : await openApp(context, input.app);
    const inputs = await inputsIn(context, app, input);
    // Checked here so a bad value fails now, not as an error drawn inside the page.
    inputValues(app, inputs, context.weekStart);
    const { component, slide } = input;
    const steps = stepsBefore(app, input.steps);
    checkPart(app, component, slide);
    const target =
      app.custom === undefined
        ? dashboardTarget(app, inputs, context, draft, slide)
        : pageTarget(
            app,
            new URLSearchParams({ customCapture: draft ? "draft" : "published" }),
            context,
            NO_SCREENSHOTS,
          );
    const capture = context.capture ?? capturePage;
    const bytes = await capture({
      ...(draft && input.steps !== undefined ? scratchTarget(target, context, app.id) : target),
      format: "jpeg",
      component,
      ...steps,
    });
    if (bytes.length > MAX_SCREENSHOT_BYTES) {
      throw new CommandError(
        "invalid_input",
        "The picture is too large to send to the AI model. Capture one component or slide instead.",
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

/** The most pictures one call brings back. A script can edit many apps, and each picture costs. */
const MAX_PICTURES = 4;

/** What to look at after these calls: each app once, as its last edit left it. */
function looksAfter(calls: readonly ScriptCall[]): Look[] {
  const looks = new Map<string, Look>();
  for (const { command, input, result } of calls) {
    const look = pictureAfter(command, input, result);
    if (look === undefined) {
      continue;
    }
    const earlier = looks.get(look.app);
    // Edits to different cards need the whole app.
    const whole = earlier !== undefined && earlier.component !== look.component;
    looks.delete(look.app);
    looks.set(look.app, whole ? { app: look.app } : look);
  }
  return [...looks.values()];
}

type Shoot = (shot: Look & { readonly draft: true }) => Promise<Envelope>;

/**
 * Pictures of what code drew after these calls edited it, or notes of why there are none. Empty
 * when their results say enough. `calls` is one command, or those a script ran. `shoot` runs
 * view.screenshot as the surface runs commands. Each of several pictures follows a line naming its app.
 */
export async function draftPictures(
  calls: readonly ScriptCall[],
  shoot: Shoot,
  signal: AbortSignal | undefined,
): Promise<(Screenshot | string)[]> {
  const looks = looksAfter(calls);
  const left = looks.slice(0, -MAX_PICTURES).map(({ app }) => app);
  const pictures = await Promise.all(
    looks.slice(-MAX_PICTURES).map(async (look) => {
      const picture = await pictureOf(look, shoot, signal);
      return looks.length === 1 || typeof picture === "string"
        ? [picture]
        : [`The next picture is of ${look.app}'s draft.`, picture];
    }),
  );
  return left.length === 0
    ? pictures.flat()
    : [
        ...pictures.flat(),
        `No picture was taken of ${listed(left)}. Look at each with view.screenshot and draft: true.`,
      ];
}

async function pictureOf(
  look: Look,
  shoot: Shoot,
  signal: AbortSignal | undefined,
): Promise<Screenshot | string> {
  const shot = await shoot({ ...look, draft: true }).catch((error: unknown) => {
    if (signal?.aborted === true) {
      throw error;
    }
    // A browser crash must not make the caller retry a write that already succeeded.
    return failure("upstream", "The browser couldn't capture the draft.");
  });
  if (shot.ok && Value.Check(Screenshot, shot.result)) {
    return shot.result;
  }
  return `Draft screenshot of ${look.app} unavailable: ${shot.ok ? "Invalid image result." : shot.error.message}`;
}
