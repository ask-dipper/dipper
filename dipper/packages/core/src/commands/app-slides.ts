// Slide deck commands: visual QA, workspace brand library persistence, spatial comments, and PPTX import.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import {
  AppId,
  BrandAsset,
  captureSlideAsLayout,
  checkSlideDeck,
  createSlideFromWorkspaceLayout,
  importSlidesPptx,
  intersectingElementIds,
  resolveWorkspaceLayouts,
  SLIDE_LAYOUTS,
  SlideCheckResult,
  SlideCommentThread,
  SlideId,
  SlideLayoutName,
  Slides,
  STARTER_BRAND_THEMES,
  starterSlideElement,
  validateWorkspaceTheme,
  WorkspaceSlideLibrary,
} from "@dipper/contracts";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { strict } from "../strict.ts";
import { findApp } from "../apps/files.ts";
import { readPreviewedDraft } from "./app-cube-drafts.ts";

const BRAND_FILE = "slides-brand.yaml";
const COMMENTS_RESULT = Type.Object({ threads: Type.Array(SlideCommentThread) }, strict);

function defaultBrandLibrary(): WorkspaceSlideLibrary {
  return { version: 1, themes: [...STARTER_BRAND_THEMES], layouts: [] };
}

function isMissingFile(err: unknown): boolean {
  return err instanceof Error && "code" in err && err.code === "ENOENT";
}

async function readBrandLibrary(repoDir: string): Promise<WorkspaceSlideLibrary> {
  let raw: string;
  try {
    raw = await readFile(join(repoDir, BRAND_FILE), "utf8");
  } catch (err) {
    if (isMissingFile(err)) {
      return defaultBrandLibrary();
    }
    throw err;
  }
  const parsed: unknown = parseYaml(raw);
  return Value.Check(WorkspaceSlideLibrary, parsed) ? parsed : defaultBrandLibrary();
}

function commentsPath(repoDir: string, appId: string): string {
  return join(repoDir, "apps", appId, "slide-comments.json");
}

async function readSlideComments(repoDir: string, appId: string): Promise<SlideCommentThread[]> {
  let raw: string;
  try {
    raw = await readFile(commentsPath(repoDir, appId), "utf8");
  } catch (err) {
    if (isMissingFile(err)) {
      return [];
    }
    throw err;
  }
  const parsed: unknown = JSON.parse(raw);
  return Value.Check(COMMENTS_RESULT, parsed) ? [...parsed.threads] : [];
}

export const appSlidesCheck = defineCommand({
  name: "app.slides.check",
  description:
    "Checks a slide deck's draft (or published deck when no draft is open) for out-of-bounds elements, overflowing text, unintended overlaps, small text, low contrast, and broken dataset or image references.",
  guidance:
    "Run app.slides.check after drafting or editing slides and fix every error and layout warning before presenting the deck to the person.",
  input: Type.Object({ app: AppId }, strict),
  output: SlideCheckResult,
  effects: "read",
  mcp: "analyst",
  role: "editor",
  example: { app: "monthly-review" },
  run: async ({ app: id }, context) => {
    const draft = await readPreviewedDraft(context, id).catch(() => undefined);
    const app = draft?.app ?? (await findApp(context, id));
    if (app.slides === undefined) {
      throw new CommandError("invalid_input", `App "${id}" is not a slide deck.`);
    }
    const datasets = new Set(Object.keys(app.datasets ?? {}));
    return { result: checkSlideDeck(app.slides, datasets) };
  },
});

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

const IMPORT_RESULT = Type.Object(
  {
    deck: Slides,
    assets: Type.Record(Type.String(), BrandAsset),
    summary: Type.Object(
      {
        slideCount: Type.Integer(),
        layoutCount: Type.Integer(),
        chartCount: Type.Integer(),
        tableCount: Type.Integer(),
        imageCount: Type.Integer(),
        fonts: Type.Array(Type.String()),
      },
      strict,
    ),
  },
  strict,
);

function validateBrandLayouts(library: WorkspaceSlideLibrary): void {
  const resolved = resolveWorkspaceLayouts(library);
  const builtInCount = SLIDE_LAYOUTS.length;
  if (resolved.length < builtInCount) {
    throw new CommandError("invalid_input", "Workspace brand library is missing built-in layouts.");
  }
  for (const layout of library.layouts) {
    const built = createSlideFromWorkspaceLayout("preview", layout.id, library);
    if (built.elements.length === 0) {
      starterSlideElement("text", "preview_el_1");
    }
  }
}

export const appSlidesBrandSave = defineCommand({
  name: "app.slides.brand.save",
  description:
    "Saves the workspace's slide brand themes and custom/overridden company layout presets to slides-brand.yaml.",
  input: Type.Object(
    { library: WorkspaceSlideLibrary, capture: Type.Optional(CAPTURE_LAYOUT) },
    strict,
  ),
  output: WorkspaceSlideLibrary,
  effects: "write",
  mcp: "analyst",
  role: "editor",
  run: async ({ library, capture }, context) => {
    let nextLibrary = library;
    if (capture !== undefined) {
      const app = await findApp(context, capture.app);
      const slide = app.slides?.slides.find((s) => s.id === capture.slide);
      if (slide === undefined) {
        throw new CommandError(
          "not_found",
          `Slide "${capture.slide}" not found in "${capture.app}".`,
        );
      }
      const captured = captureSlideAsLayout(slide, capture);
      nextLibrary = {
        ...library,
        layouts: [...library.layouts.filter((l) => l.id !== captured.id), captured],
      };
    }
    for (const item of nextLibrary.themes) {
      const problems = validateWorkspaceTheme(item.theme);
      if (problems.length > 0) {
        throw new CommandError("invalid_input", `Theme "${item.name}": ${problems.join(" ")}`);
      }
    }
    validateBrandLayouts(nextLibrary);
    const target = join(context.repoDir, BRAND_FILE);
    await writeFile(target, stringifyYaml(nextLibrary), "utf8");
    return { result: nextLibrary };
  },
});

export const appSlidesCommentsList = defineCommand({
  name: "app.slides.comments.list",
  description: "Lists spatial comment threads saved on a slide deck.",
  input: Type.Object({ app: AppId }, strict),
  output: COMMENTS_RESULT,
  effects: "read",
  mcp: false,
  role: "viewer",
  example: { app: "monthly-review" },
  run: async ({ app }, context) => ({
    result: { threads: await readSlideComments(context.repoDir, app) },
  }),
});

export const appSlidesCommentsSave = defineCommand({
  name: "app.slides.comments.save",
  description: "Persists spatial comment threads for a slide deck.",
  input: Type.Object({ app: AppId, threads: Type.Array(SlideCommentThread) }, strict),
  output: COMMENTS_RESULT,
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ app: id, threads }, context) => {
    const opened = await findApp(context, id).catch(() => undefined);
    const slides = opened?.slides?.slides ?? [];
    const normalized = threads.map((thread) => {
      if (thread.anchor.kind !== "region" || thread.anchor.elementIds.length > 0) {
        return thread;
      }
      const slide = slides.find((s) => s.id === thread.anchor.slideId);
      if (slide === undefined) {
        return thread;
      }
      return {
        ...thread,
        anchor: {
          ...thread.anchor,
          elementIds: intersectingElementIds(thread.anchor.box, slide.elements),
        },
      };
    });
    const target = commentsPath(context.repoDir, id);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, `${JSON.stringify({ threads: normalized }, null, 2)}\n`, "utf8");
    return { result: { threads: normalized } };
  },
});

export const appSlidesImport = defineCommand({
  name: "app.slides.import",
  description:
    "Parses a PowerPoint (.pptx) archive (base64-encoded) into a Dipper Slides deck, brand theme, embedded assets, and import summary.",
  input: Type.Object({ base64: Type.String({ minLength: 1 }) }, strict),
  output: IMPORT_RESULT,
  effects: "read",
  mcp: "analyst",
  role: "editor",
  run: async ({ base64 }) => {
    const bytes = new Uint8Array(Buffer.from(base64, "base64"));
    const imported = await importSlidesPptx(bytes);
    return {
      result: {
        deck: imported.deck,
        assets: { ...imported.assets },
        summary: { ...imported.summary, fonts: [...imported.summary.fonts] },
      },
    };
  },
});
