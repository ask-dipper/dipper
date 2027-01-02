// Slide deck commands: the workspace's themes and layouts, and a deck's pictures.
// app.check checks a deck, and app.edit changes one.
import Type, { type Static } from "typebox";
import {
  AppId,
  AssetId,
  captureSlideAsLayout,
  createSlideFromWorkspaceLayout,
  resolveWorkspaceLayouts,
  Slide,
  SlideId,
  SlideImage,
  SlideLayoutName,
  WorkspaceSlideLibrary,
  type WorkspaceSlideLayout,
} from "@dipper/contracts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { strict } from "../strict.ts";
import { openAppDraft } from "../apps/drafts/draft.ts";
import { findApp } from "../apps/files.ts";
import { changeBrandLibrary, readBrandLibrary } from "../apps/slides-brand.ts";
import { notADeck, openDeck } from "../apps/slides-deck.ts";
import { addSlideImage, fetchSlideImage, readSlideImage } from "../apps/slides-images.ts";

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

/** Refuses anyone who can't change the deck's draft, and an app that isn't a deck. */
async function openDeckToChange(context: Context, id: string): Promise<void> {
  const { app } = await openAppDraft(context, id, { change: true });
  if (app.slides === undefined) {
    throw notADeck(id);
  }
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
  orAppEdit: true,
  run: async ({ app, name, dataUrl }, context) => {
    await openDeckToChange(context, app);
    return { result: await addSlideImage(context, app, { name, dataUrl }) };
  },
});

export const appSlidesImagesFetch = defineCommand({
  name: "app.slides.images.fetch",
  description:
    "Copies a PNG, JPEG or SVG picture of up to 3 MB from a web address into a slide deck and returns its id, which an image element names as asset. Use it for any picture on the web: one that a slide only links to with src is blank in screenshots and downloaded files.",
  input: Type.Object(
    { app: AppId, url: Type.String({ pattern: "^https://[^\\s/]+", maxLength: 2048 }) },
    strict,
  ),
  // Without the picture itself, which would fill the AI model's context.
  output: Type.Object({ id: AssetId, name: SlideImage.properties.name }, strict),
  effects: "write",
  mcp: false,
  draft: true,
  role: "editor",
  orAppEdit: true,
  run: async ({ app, url }, context) => {
    await openDeckToChange(context, app);
    const { id, name } = await fetchSlideImage(context, app, url);
    return { result: { id, name } };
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
    await openDeck(context, app);
    const image = await readSlideImage(context, app, id);
    if (image === undefined) {
      throw new CommandError("not_found", `The deck has no picture ${id}.`);
    }
    return { result: image };
  },
});
