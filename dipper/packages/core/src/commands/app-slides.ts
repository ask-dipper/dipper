// Slide deck commands: the workspace's themes and layouts, a deck's comments and pictures, and
// bringing in a PowerPoint file. app.check checks a deck, and app.edit changes one.
import { randomUUID } from "node:crypto";
import Type, { type Static } from "typebox";
import {
  AppId,
  AssetId,
  captureSlideAsLayout,
  CommentAnchor,
  createSlideFromWorkspaceLayout,
  importSlidesPptx,
  UnreadableFile,
  intersectingElementIds,
  resolveWorkspaceLayouts,
  Slide,
  SlideCommentThread,
  SlideId,
  SlideImage,
  SlideLayoutName,
  WorkspaceSlideLibrary,
  type Slides,
  type WorkspaceSlideLayout,
} from "@dipper/contracts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { strict } from "../strict.ts";
import { openAppDraft, publishedText } from "../apps/drafts/draft.ts";
import { DraftView } from "../apps/drafts/schema.ts";
import { findApp } from "../apps/files.ts";
import { changeBrandLibrary, readBrandLibrary } from "../apps/slides-brand.ts";
import {
  changeSlideComments,
  changeSlideThread,
  readSlideComments,
} from "../apps/slides-comments.ts";
import { addSlideImage, readSlideImage } from "../apps/slides-images.ts";
import { feedsModel } from "../surface.ts";
import { importDeck } from "./app-slides-import.ts";

const COMMENTS_RESULT = Type.Object({ threads: Type.Array(SlideCommentThread) }, strict);

function notADeck(id: string): CommandError {
  return new CommandError("invalid_input", `App "${id}" is not a slide deck.`);
}

/**
 * The deck's slides, for someone who can open it: anyone who can see it once it's published, and
 * before that only the editors who can open its draft. Its comments follow the same access.
 */
async function openSlides(context: Context, id: string): Promise<Slides> {
  const published = (await publishedText(context.repoDir, id)) !== undefined;
  const app = published
    ? await findApp(context, id)
    : (await openAppDraft(context, id, { change: false })).app;
  if (app.slides === undefined) {
    throw notADeck(id);
  }
  return app.slides;
}

export const appSlidesBrandGet = defineCommand({
  name: "app.slides.brand.get",
  description:
    "Reads the workspace's slide brand themes and custom/overridden company layout presets.",
  input: Type.Object({}, strict),
  output: WorkspaceSlideLibrary,
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (_input, context) => ({ result: await readBrandLibrary(context.repoDir) }),
});

const LayoutShown = Type.Object(
  {
    id: SlideId,
    label: Type.String(),
    description: Type.String(),
    elements: Slide.properties.elements,
  },
  strict,
);

export const appSlidesLayouts = defineCommand({
  name: "app.slides.layouts",
  description:
    "Lists every slide layout here, Dipper's own and the company's, with the elements each places. To use a company layout, add a slide with its elements through app.edit's slide.add.",
  input: Type.Object({}, strict),
  output: Type.Object({ layouts: Type.Array(LayoutShown) }, strict),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (_input, context) => {
    const library = await readBrandLibrary(context.repoDir);
    return {
      result: {
        layouts: resolveWorkspaceLayouts(library).map(({ id, label, description }) => ({
          ...{ id, label, description },
          elements: createSlideFromWorkspaceLayout("new", id, library).elements,
        })),
      },
    };
  },
});

const CAPTURE_LAYOUT = Type.Object(
  {
    app: AppId,
    slide: SlideId,
    id: SlideId,
    label: Type.String({ minLength: 1, maxLength: 80 }),
    description: Type.String({ maxLength: 200 }),
    overrides: Type.Optional(SlideLayoutName),
  },
  strict,
);

export const appSlidesBrandSave = defineCommand({
  name: "app.slides.brand.save",
  description:
    "Replaces the workspace's slide themes and layouts in slides-brand.yaml, and commits it. With capture, a slide of a published deck becomes one more layout. Refuses a file that has problems. Only admins can.",
  input: Type.Object(
    { library: WorkspaceSlideLibrary, capture: Type.Optional(CAPTURE_LAYOUT) },
    strict,
  ),
  output: WorkspaceSlideLibrary,
  effects: "write",
  mcp: "analyst",
  role: "editor",
  admin: true,
  run: async ({ library, capture }, context) => {
    const captured = capture === undefined ? undefined : await capturedLayout(context, capture);
    const next =
      captured === undefined
        ? library
        : {
            ...library,
            layouts: [...library.layouts.filter(({ id }) => id !== captured.id), captured],
          };
    return { result: await changeBrandLibrary(context, () => next) };
  },
});

async function capturedLayout(
  context: Context,
  capture: Static<typeof CAPTURE_LAYOUT>,
): Promise<WorkspaceSlideLayout> {
  const app = await findApp(context, capture.app);
  const slide = app.slides?.slides.find(({ id }) => id === capture.slide);
  if (slide === undefined) {
    throw new CommandError("not_found", `Slide "${capture.slide}" not found in "${capture.app}".`);
  }
  return captureSlideAsLayout(slide, capture);
}

export const appSlidesImagesAdd = defineCommand({
  name: "app.slides.images.add",
  description:
    "Adds a PNG, JPEG or SVG picture of up to 3 MB to a slide deck and returns its id, which an image element names as asset. Dipper keeps the picture in its database.",
  input: Type.Object(
    { app: AppId, name: SlideImage.properties.name, dataUrl: SlideImage.properties.dataUrl },
    strict,
  ),
  output: SlideImage,
  effects: "write",
  mcp: false,
  draft: true,
  role: "editor",
  run: async ({ app, name, dataUrl }, context) => {
    const { app: deck } = await openAppDraft(context, app, { change: true });
    if (deck.slides === undefined) {
      throw notADeck(app);
    }
    return { result: await addSlideImage(context, app, { name, dataUrl }) };
  },
});

export const appSlidesImagesGet = defineCommand({
  name: "app.slides.images.get",
  description: "Reads one picture of a slide deck, for anyone who can open the deck.",
  input: Type.Object({ app: AppId, id: AssetId }, strict),
  output: SlideImage,
  effects: "read",
  mcp: false,
  role: "viewer",
  run: async ({ app, id }, context) => {
    await openSlides(context, app);
    const image = await readSlideImage(context, app, id);
    if (image === undefined) {
      throw new CommandError("not_found", `The deck has no picture ${id}.`);
    }
    return { result: image };
  },
});

export const appSlidesCommentsList = defineCommand({
  name: "app.slides.comments.list",
  description: "Lists spatial comment threads saved on a slide deck, for anyone who can open it.",
  input: Type.Object({ app: AppId }, strict),
  output: COMMENTS_RESULT,
  effects: "read",
  mcp: false,
  role: "viewer",
  example: { app: "monthly-review" },
  run: async ({ app }, context) => {
    await openSlides(context, app);
    return { result: { threads: await readSlideComments(context, app) } };
  },
});

const CommentText = Type.String({ minLength: 1, maxLength: 4000 });
const ThreadId = Type.String({ minLength: 1, maxLength: 64, description: "The thread's id." });

/** What the caller says, signed by the server: who, when, and whether Dipper wrote it for them. */
function signed(text: string, context: Context): SlideCommentThread["messages"][number] {
  return {
    id: randomUUID(),
    author: context.person.email,
    role: feedsModel(context.surface) ? "dipper" : "person",
    text,
    at: context.now().toISOString(),
  };
}

export const appSlidesCommentsAdd = defineCommand({
  name: "app.slides.comments.add",
  description:
    "Pins a comment to an element or a region of a slide, signed with the caller's name. Anyone who can open the deck may. The new thread is first in the result.",
  input: Type.Object(
    {
      app: AppId,
      anchor: CommentAnchor,
      text: CommentText,
      aimedAtDipper: Type.Optional(
        Type.Boolean({ description: "True when it asks Dipper for a change to the deck." }),
      ),
    },
    strict,
  ),
  output: COMMENTS_RESULT,
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ app, anchor, text, aimedAtDipper }, context) => {
    const { slides } = await openSlides(context, app);
    const slide = slides.find((each) => each.id === anchor.slideId);
    const message = signed(text, context);
    const thread: SlideCommentThread = {
      id: randomUUID(),
      appId: app,
      anchor:
        anchor.kind === "region" && anchor.elementIds.length === 0 && slide !== undefined
          ? { ...anchor, elementIds: intersectingElementIds(anchor.box, slide.elements) }
          : anchor,
      status: "open",
      ...(aimedAtDipper === true ? { aimedAtDipper } : {}),
      messages: [message],
      createdAt: message.at,
    };
    const threads = await changeSlideComments(context, app, (all) => [thread, ...all]);
    return { result: { threads } };
  },
});

export const appSlidesCommentsReply = defineCommand({
  name: "app.slides.comments.reply",
  description:
    "Replies to a comment thread on a slide deck, signed with the caller's name. Anyone who can open the deck may.",
  input: Type.Object({ app: AppId, thread: ThreadId, text: CommentText }, strict),
  output: COMMENTS_RESULT,
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ app, thread, text }, context) => {
    await openSlides(context, app);
    const message = signed(text, context);
    const threads = await changeSlideThread(context, app, thread, (now) => ({
      ...now,
      messages: [...now.messages, message],
    }));
    return { result: { threads } };
  },
});

export const appSlidesCommentsResolve = defineCommand({
  name: "app.slides.comments.resolve",
  description:
    "Resolves a comment thread on a slide deck, or opens it again with resolved: false. Anyone who can open the deck may.",
  input: Type.Object({ app: AppId, thread: ThreadId, resolved: Type.Boolean() }, strict),
  output: COMMENTS_RESULT,
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ app, thread, resolved }, context) => {
    await openSlides(context, app);
    const by = { resolvedBy: context.person.email, resolvedAt: context.now().toISOString() };
    const threads = await changeSlideThread(context, app, thread, (now) => {
      const { resolvedBy: _by, resolvedAt: _at, ...open } = now;
      return resolved ? { ...open, status: "resolved", ...by } : { ...open, status: "open" };
    });
    return { result: { threads } };
  },
});

const IMPORT_SUMMARY = Type.Object(
  {
    slideCount: Type.Integer(),
    layoutCount: Type.Integer(),
    chartCount: Type.Integer(),
    tableCount: Type.Integer(),
    imageCount: Type.Integer(),
    skippedCount: Type.Integer({
      description: "Charts, tables and pictures left out, as unreadable or too large.",
    }),
    fonts: Type.Array(Type.String()),
  },
  strict,
);

export const appSlidesImport = defineCommand({
  name: "app.slides.import",
  description:
    "Replaces the slides of a deck's draft with those of a PowerPoint (.pptx) file, given in base64. Its charts and tables become Dipper's own, over the numbers the file holds, which aren't governed. Its pictures are kept with the deck. Returns the draft and what came over.",
  input: Type.Object({ app: AppId, base64: Type.String({ minLength: 1 }) }, strict),
  output: Type.Object({ draft: DraftView, summary: IMPORT_SUMMARY }, strict),
  effects: "write",
  mcp: "analyst",
  draft: true,
  role: "editor",
  run: async ({ app, base64 }, context) => {
    const file = new Uint8Array(Buffer.from(base64, "base64"));
    const imported = await importSlidesPptx(file).catch((error: unknown) => {
      throw error instanceof UnreadableFile
        ? new CommandError("invalid_input", error.message)
        : error;
    });
    const draft = await importDeck(context, app, imported);
    return {
      result: {
        draft,
        summary: { ...imported.summary, fonts: [...imported.summary.fonts] },
      },
    };
  },
});
