// Workspace brand themes and editable/custom company layout presets (concept/slides.md#layouts-presets-and-brand-styling).
import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { isBrandFile, SlideFont } from "./slides-brand-files.ts";
import {
  SlideElement,
  SlideId,
  SlideLayoutName,
  SlideTheme,
  type Slide,
  type Slides,
} from "./slides.ts";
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
    defaultTheme: Type.Optional({
      ...SlideId,
      description: "The id of the theme each new deck starts with.",
    }),
    fonts: Type.Optional(Type.Array(SlideFont, { maxItems: 20 })),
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

type SlideColor = "background" | "surface" | "ink" | "muted" | "accent" | "good" | "bad";

const FALLBACK_THEME_HEX: Readonly<Record<SlideColor, string>> = {
  background: "#ffffff",
  surface: "#f1f5f9",
  ink: "#0f172a",
  muted: "#545b69",
  accent: "#d9574f",
  good: "#1d7a45",
  bad: "#c62f2b",
};

/** Returns the theme color hex or a sensible default hex for color pickers. */
export function themeColorOrDefault(theme: SlideTheme, key: SlideColor): string {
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
  const chartBackground = themeColorOrDefault(theme, "background");
  const drawn = [...(theme.series ?? []), theme.good, theme.bad].filter(
    (each) => each !== undefined,
  );
  for (const color of drawn) {
    const ratio = contrastRatio(color, chartBackground);
    if (ratio < 3) {
      problems.push(
        `Chart color ${color} has low contrast (${ratio.toFixed(1)}:1, need 3.0:1) against ${chartBackground}.`,
      );
    }
  }
  return problems;
}

/** What a theme or layout names that other decks can't use, or the library doesn't hold. */
export function libraryProblems({
  themes,
  layouts,
  defaultTheme,
}: WorkspaceSlideLibrary): string[] {
  const logos = themes
    .filter(({ theme: { logo } }) => logo !== undefined && !isBrandFile(logo.asset))
    .map(
      ({ name }) =>
        `Theme "${name}" has a logo that only one deck keeps. An admin can add it to the brand in a deck's Brand & Layouts panel.`,
    );
  const pictures = layouts.flatMap(({ label, elements }) =>
    elements.some(
      (each) => each.kind === "image" && each.asset !== undefined && !isBrandFile(each.asset),
    )
      ? `Layout "${label}" has a picture that only one deck keeps. An admin can add it to the brand in a deck's Brand & Layouts panel.`
      : [],
  );
  const missing =
    defaultTheme === undefined || themes.some(({ id }) => id === defaultTheme)
      ? []
      : [`No theme has the id ${defaultTheme}, which defaultTheme names.`];
  return [...logos, ...pictures, ...missing];
}

/** The theme a new deck starts with: the company's default, or Dipper's own look. */
export const startingTheme = ({ themes, defaultTheme }: WorkspaceSlideLibrary): SlideTheme =>
  themes.find(({ id }) => id === defaultTheme)?.theme ?? { showSlideNumbers: true };

/** What a new deck holds: one title slide, in the company's layout and default theme. */
export const starterSlides = (
  title: string,
  library: WorkspaceSlideLibrary = EMPTY_SLIDE_LIBRARY,
): Slides => ({
  version: 1,
  theme: startingTheme(library),
  slides: [createSlideFromWorkspaceLayout("s1", "title", library, title)],
});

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
