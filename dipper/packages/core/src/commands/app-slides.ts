// Slide deck commands: the workspace's themes and layouts, and a deck's pictures.
// app.check checks a deck, and app.edit changes one.
import Type, { type Static } from "typebox";
import {
  addLayouts,
  AppId,
  AssetId,
  captureSlideAsLayout,
  createSlideFromWorkspaceLayout,
  MAX_LAYOUTS,
  moveLayouts,
  resolveWorkspaceLayouts,
  Slide,
  SlideBrandFile,
  SlideFontFile,
  SlideId,
  SlideImage,
  SlideLayoutName,
  WorkspaceSlideLibrary,
  WorkspaceSlideLayout,
} from "@dipper/contracts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { strict } from "../strict.ts";
import { openAppDraft } from "../apps/drafts/draft.ts";
import { findApp } from "../apps/files.ts";
import { addBrandFile, brandPictures, readBrandFile } from "../apps/slides-brand-files.ts";
import { addBrandFont, changeBrandLibrary, readBrandLibrary } from "../apps/slides-brand.ts";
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
    from: Type.Enum(["theme", "company", "dipper"]),
    overrides: Type.Optional(SlideLayoutName),
    background: Slide.properties.background,
    elements: Slide.properties.elements,
  },
  strict,
);

export const appSlidesLayouts = defineCommand({
  name: "app.slides.layouts",
  description:
    "Lists the slide layouts a deck can use, with the elements each places: its theme's own, then the company's for every deck, then Dipper's, as from says. Name the deck in app, or a theme by its id. With neither, no theme's layouts are listed. overrides is the layout of Dipper's that one takes the place of. To use one, pass its id, and its from where two share an id, to app.edit's slide.apply_layout.",
  input: Type.Object({ app: Type.Optional(AppId), theme: Type.Optional(SlideId) }, strict),
  output: Type.Object({ layouts: Type.Array(LayoutShown) }, strict),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async ({ app, theme }, context) => {
    const library = await readBrandLibrary(context.repoDir);
    const themeId = theme ?? (app === undefined ? undefined : await deckTheme(context, app));
    return {
      result: {
        layouts: resolveWorkspaceLayouts(library, themeId).map((layout) => {
          const use = { library, themeId, from: layout.from };
          const { background, elements } = createSlideFromWorkspaceLayout("new", layout.id, use);
          return { ...layout, ...(background === undefined ? {} : { background }), elements };
        }),
      },
    };
  },
});

/** The theme a deck records, as anyone who can open the deck may read. */
async function deckTheme(context: Context, id: string): Promise<string | undefined> {
  const { slides } = await openDeck(context, id);
  return slides.themeId;
}

const CaptureLayout = Type.Object(
  {
    app: AppId,
    slide: SlideId,
    id: { ...SlideId, description: "The layout's id. One with the id there already is replaced." },
    label: Type.Optional({
      ...WorkspaceSlideLayout.properties.label,
      description: "The layout's name. The slide's title otherwise.",
    }),
    description: Type.Optional(WorkspaceSlideLayout.properties.description),
    overrides: Type.Optional({
      ...SlideLayoutName,
      description: "The layout of Dipper's it takes the place of, such as title for a cover.",
    }),
    theme: Type.Optional({
      ...SlideId,
      description: "The theme that holds the layout. Left out, every deck can use it.",
    }),
  },
  strict,
);
type CaptureLayout = Static<typeof CaptureLayout>;

const MoveLayouts = Type.Object(
  {
    layouts: Type.Array(SlideId, { minItems: 1, description: "The shared layouts' ids." }),
    theme: { ...SlideId, description: "The theme that takes them." },
  },
  strict,
);

export const appSlidesBrandSave = defineCommand({
  name: "app.slides.brand.save",
  description:
    "Changes the company's slide themes and layouts in slides-brand.yaml, in one commit. capture saves slides of decks as layouts, in a theme or for every deck, and can take a whole deck's at once. move puts layouts every deck shares into a theme. Both add to what is saved now. library replaces everything, before either, so send it only to change a theme itself, to delete one, or to set the default. Each theme can hold layouts of its own, and defaultTheme names the theme each new deck starts with. Existing decks never change. Refuses the whole change when any part has problems. Only admins can.",
  example: {
    capture: [
      {
        app: "october-review",
        slide: "s1",
        id: "cover",
        label: "Cover",
        overrides: "title",
        theme: "acme_night",
      },
    ],
  },
  input: Type.Object(
    {
      library: Type.Optional(WorkspaceSlideLibrary),
      capture: Type.Optional(Type.Array(CaptureLayout, { minItems: 1, maxItems: MAX_LAYOUTS })),
      move: Type.Optional(MoveLayouts),
    },
    { ...strict, minProperties: 1 },
  ),
  output: WorkspaceSlideLibrary,
  effects: "write",
  mcp: "analyst",
  role: "editor",
  admin: true,
  run: async ({ library, capture = [], move }, context) => {
    const layouts = await capturedLayouts(context, capture);
    return {
      result: await changeBrandLibrary(context, (now) => {
        const moved = move === undefined ? undefined : checkedMove(library ?? now, move);
        return layouts.reduce(
          (next, { layout, theme }) => {
            checkTheme(next, theme);
            return addLayouts(next, [layout], theme);
          },
          moved ?? library ?? now,
        );
      }),
    };
  },
});

function checkTheme({ themes }: WorkspaceSlideLibrary, theme: string | undefined): void {
  if (theme !== undefined && themes.every(({ id }) => id !== theme)) {
    throw new CommandError("not_found", `The company has no slide theme ${theme}.`);
  }
}

function checkedMove(
  library: WorkspaceSlideLibrary,
  move: Static<typeof MoveLayouts>,
): WorkspaceSlideLibrary {
  checkTheme(library, move.theme);
  const missing = move.layouts.find((id) => library.layouts.every((each) => each.id !== id));
  if (missing !== undefined) {
    throw new CommandError("not_found", `The company shares no slide layout ${missing}.`);
  }
  return moveLayouts(library, move);
}

/** Each slide as a layout, with its pictures copied to the brand once all the slides are found. */
async function capturedLayouts(
  context: Context,
  captures: readonly CaptureLayout[],
): Promise<{ readonly layout: WorkspaceSlideLayout; readonly theme: string | undefined }[]> {
  const places = captures.map(({ id, theme }) => `${theme ?? ""} ${id}`);
  const twice = captures.find((_, index) => places.indexOf(places[index] ?? "") !== index);
  if (twice !== undefined) {
    throw new CommandError("invalid_input", `Two of the slides would be the layout ${twice.id}.`);
  }
  const slides: { readonly capture: CaptureLayout; readonly slide: Slide }[] = [];
  for (const capture of captures) {
    const app = await findApp(context, capture.app);
    const slide = app.slides?.slides.find(({ id }) => id === capture.slide);
    if (slide === undefined) {
      throw new CommandError(
        "not_found",
        `Slide "${capture.slide}" not found in "${capture.app}".`,
      );
    }
    slides.push({ capture, slide });
  }
  const keep = brandPictures(context, async (app, id) => readSlideImage(context, app, id));
  const layouts = [];
  for (const { capture, slide } of slides) {
    const { app, id, label, description = "", overrides, theme } = capture;
    const named = {
      ...{ id, description, overrides },
      label: (label ?? slide.title ?? slide.id).slice(0, 80) || slide.id,
    };
    layouts.push({ layout: await keep(app, captureSlideAsLayout(slide, named)), theme });
  }
  return layouts;
}

export const appSlidesBrandFilesAdd = defineCommand({
  name: "app.slides.brand.files.add",
  description:
    "Keeps a PNG, JPEG or SVG picture of up to 3 MB, such as a logo, that any deck, theme or layout here can name by the id returned. Nothing shows it until a deck names it or an admin saves it in the brand.",
  input: Type.Object(
    { name: SlideImage.properties.name, dataUrl: SlideImage.properties.dataUrl },
    strict,
  ),
  output: SlideBrandFile,
  effects: "write",
  mcp: false,
  // A person picks the file on the page. An agent would have to write out all its bytes.
  agent: false,
  role: "editor",
  run: async (input, context) => ({ result: await addBrandFile(context, input) }),
});

export const appSlidesBrandFontsAdd = defineCommand({
  name: "app.slides.brand.fonts.add",
  description:
    "Adds a WOFF2, WOFF, TTF or OTF font file of up to 3 MB to the company's slide fonts, and returns the brand. Its file name says its family, weight and slant, as AcmeSans-BoldItalic.woff2 does. Only admins can.",
  input: Type.Object(
    { name: SlideFontFile.properties.name, dataUrl: SlideFontFile.properties.dataUrl },
    strict,
  ),
  output: WorkspaceSlideLibrary,
  effects: "write",
  mcp: false,
  agent: false,
  role: "editor",
  admin: true,
  run: async (input, context) => ({ result: await addBrandFont(context, input) }),
});

export const appSlidesBrandFilesGet = defineCommand({
  name: "app.slides.brand.files.get",
  description: "Reads one picture or font of the workspace's slide brand.",
  input: Type.Object({ id: AssetId }, strict),
  output: SlideBrandFile,
  effects: "read",
  mcp: false,
  role: "viewer",
  run: async ({ id }, context) => {
    const file = await readBrandFile(context, id);
    if (file === undefined) {
      throw new CommandError("not_found", `The slide brand has no file ${id}.`);
    }
    return { result: file };
  },
});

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
