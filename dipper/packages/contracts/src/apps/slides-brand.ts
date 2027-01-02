// Workspace brand themes and editable/custom company layout presets (concept/slides.md#layouts-presets-and-brand-styling).
import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { SlideElement, SlideId, SlideLayoutName, SlideTheme, type Slide } from "./slides.ts";
import { buildLayoutElements, idPrefix, SLIDE_LAYOUTS } from "./slides-layouts.ts";
import { contrastRatio } from "./slides-check.ts";

export const WorkspaceSlideTheme = Type.Object(
  {
    id: SlideId,
    name: Type.String({ minLength: 1, maxLength: 80 }),
    description: Type.Optional(Type.String({ maxLength: 200 })),
    theme: SlideTheme,
  },
  strict,
);
export type WorkspaceSlideTheme = Static<typeof WorkspaceSlideTheme>;

export const WorkspaceSlideLayout = Type.Object(
  {
    id: SlideId,
    label: Type.String({ minLength: 1, maxLength: 80 }),
    description: Type.String({ maxLength: 200 }),
    overrides: Type.Optional(SlideLayoutName),
    elements: Type.Array(SlideElement),
  },
  strict,
);
export type WorkspaceSlideLayout = Static<typeof WorkspaceSlideLayout>;

export const WorkspaceSlideLibrary = Type.Object(
  {
    version: Type.Literal(1),
    defaultThemeId: Type.Optional(SlideId),
    themes: Type.Array(WorkspaceSlideTheme, { maxItems: 30 }),
    layouts: Type.Array(WorkspaceSlideLayout, { maxItems: 40 }),
  },
  strict,
);
export type WorkspaceSlideLibrary = Static<typeof WorkspaceSlideLibrary>;

export interface ResolvedSlideLayout {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly builtIn?: SlideLayoutName | undefined;
  readonly customized: boolean;
  readonly custom: boolean;
}

/** The library of a workspace with no slides-brand.yaml. Companies add their own themes there. */
export const EMPTY_SLIDE_LIBRARY: WorkspaceSlideLibrary = {
  version: 1,
  themes: [
    {
      id: "dipper_default",
      name: "Dipper Default",
      description: "Follows the workspace light/dark theme tokens",
      theme: { showSlideNumbers: true },
    },
  ],
  layouts: [],
};

const FALLBACK_THEME_HEX: Readonly<Record<"background" | "surface" | "ink" | "accent", string>> = {
  background: "#ffffff",
  surface: "#f1f5f9",
  ink: "#0f172a",
  accent: "#d9574f",
};

/** Returns the theme color hex or a sensible default hex for color pickers. */
export function themeColorOrDefault(
  theme: SlideTheme,
  key: "background" | "surface" | "ink" | "accent",
): string {
  return theme[key] ?? FALLBACK_THEME_HEX[key];
}

/** Checks WCAG contrast on explicit theme colors before saving a workspace brand theme. */
export function validateWorkspaceTheme(theme: SlideTheme): string[] {
  const problems: string[] = [];
  if (theme.background !== undefined || theme.ink !== undefined) {
    const bg = themeColorOrDefault(theme, "background");
    const ink = themeColorOrDefault(theme, "ink");
    const ratio = contrastRatio(ink, bg);
    if (ratio < 4.5) {
      problems.push(
        `Ink color ${ink} has low contrast (${ratio.toFixed(1)}:1, need 4.5:1) against ${bg}.`,
      );
    }
  }
  if (theme.background !== undefined && theme.muted !== undefined) {
    const ratio = contrastRatio(theme.muted, theme.background);
    if (ratio < 3) {
      problems.push(
        `Muted text ${theme.muted} has low contrast (${ratio.toFixed(1)}:1, need 3.0:1) against ${theme.background}.`,
      );
    }
  }
  return problems;
}

/** Lists built-in layouts (reflecting any workspace overrides) followed by custom company layouts. */
export function resolveWorkspaceLayouts(library?: WorkspaceSlideLibrary): ResolvedSlideLayout[] {
  const overrides = new Map<SlideLayoutName, WorkspaceSlideLayout>();
  const customLayouts: ResolvedSlideLayout[] = [];

  for (const layout of library?.layouts ?? []) {
    if (layout.overrides !== undefined) {
      overrides.set(layout.overrides, layout);
    } else {
      customLayouts.push({
        id: layout.id,
        label: layout.label,
        description: layout.description,
        customized: false,
        custom: true,
      });
    }
  }

  const builtIns: ResolvedSlideLayout[] = SLIDE_LAYOUTS.map((meta) => {
    const override = overrides.get(meta.name);
    return {
      id: meta.name,
      label: override?.label ?? meta.label,
      description: override?.description ?? meta.description,
      builtIn: meta.name,
      customized: override !== undefined,
      custom: false,
    };
  });

  return [...builtIns, ...customLayouts];
}

function cloneElementsFor(elements: readonly SlideElement[], slideId: string): SlideElement[] {
  return elements.map((el, index) => ({
    ...el,
    id: `${idPrefix(slideId)}_el_${String(index + 1)}`,
    at: { ...el.at },
  }));
}

function applyTitleText(elements: readonly SlideElement[], title: string | undefined): void {
  if (title === undefined) {
    return;
  }
  const heading = elements.find((el) => el.kind === "text" && el.role === "title");
  if (heading !== undefined && heading.kind === "text") {
    heading.content = title;
  }
}

/** The layout by that id, or the last that overrides it, as resolveWorkspaceLayouts lists it. */
function findCustomLayout(
  layoutId: string,
  library?: WorkspaceSlideLibrary,
): WorkspaceSlideLayout | undefined {
  return library?.layouts.findLast((item) => item.id === layoutId || item.overrides === layoutId);
}

/** Creates a slide from a workspace custom/overridden layout or built-in preset. */
export function createSlideFromWorkspaceLayout(
  slideId: string,
  layoutId: string,
  library?: WorkspaceSlideLibrary,
  title?: string,
): Slide {
  const customMatch = findCustomLayout(layoutId, library);
  const builtInMeta = SLIDE_LAYOUTS.find((item) => item.name === layoutId);
  const elements =
    customMatch !== undefined
      ? cloneElementsFor(customMatch.elements, slideId)
      : buildLayoutElements(builtInMeta?.name ?? "blank", slideId);
  applyTitleText(elements, title);
  const resolvedTitle = title ?? customMatch?.label ?? builtInMeta?.label;
  return {
    id: slideId,
    ...(builtInMeta === undefined ? {} : { layout: builtInMeta.name }),
    ...(resolvedTitle === undefined ? {} : { title: resolvedTitle }),
    elements,
  };
}

/** Captures an existing slide as a reusable workspace layout preset or built-in override. */
export function captureSlideAsLayout(
  slide: Slide,
  opts: {
    readonly id: string;
    readonly label: string;
    readonly description: string;
    readonly overrides?: SlideLayoutName | undefined;
  },
): WorkspaceSlideLayout {
  return {
    id: opts.id,
    label: opts.label,
    description: opts.description,
    ...(opts.overrides === undefined ? {} : { overrides: opts.overrides }),
    elements: slide.elements.map((el) => ({ ...el, at: { ...el.at } })),
  };
}
