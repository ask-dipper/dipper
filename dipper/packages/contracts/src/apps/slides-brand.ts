// Workspace brand themes and editable/custom company layout presets (concept/slides.md#layouts-presets-and-brand-styling).
import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { isBrandFile, SlideFont } from "./slides-brand-files.ts";
import {
  SLIDE_COMPONENT_WORDS,
  SlideElement,
  SlideId,
  SlideLayoutName,
  SlideTheme,
  type ComponentElement,
  Slide,
  type Slides,
} from "./slides.ts";
import { buildLayoutElements, idPrefix, SLIDE_LAYOUTS } from "./slides-layouts.ts";
import { compareDataset } from "./kinds/kpi.ts";
import { contrastRatio } from "./slides-check.ts";
import { markMissingTokens } from "./slides-tokens.ts";

/** The most layouts a theme holds, and the most the company shares beside its themes. */
export const MAX_LAYOUTS = 40;

export const WorkspaceSlideLayout = Type.Object(
  {
    id: SlideId,
    label: Type.String({ minLength: 1, maxLength: 80 }),
    description: Type.String({ maxLength: 200 }),
    overrides: Type.Optional(SlideLayoutName),
    background: Slide.properties.background,
    elements: Type.Array(SlideElement),
  },
  strict,
);
export type WorkspaceSlideLayout = Static<typeof WorkspaceSlideLayout>;

export const WorkspaceSlideTheme = Type.Object(
  {
    id: SlideId,
    name: Type.String({ minLength: 1, maxLength: 80 }),
    description: Type.Optional(Type.String({ maxLength: 200 })),
    theme: SlideTheme,
    layouts: Type.Optional({
      ...Type.Array(WorkspaceSlideLayout, { maxItems: MAX_LAYOUTS }),
      description:
        "The theme's own layouts, which only decks that use the theme list. One with overrides takes the place of that layout of Dipper's.",
    }),
  },
  strict,
);
export type WorkspaceSlideTheme = Static<typeof WorkspaceSlideTheme>;

export const WorkspaceSlideLibrary = Type.Object(
  {
    version: Type.Literal(1),
    defaultThemeId: Type.Optional(SlideId),
    themes: Type.Array(WorkspaceSlideTheme, { maxItems: 30 }),
    layouts: Type.Array(WorkspaceSlideLayout, {
      maxItems: MAX_LAYOUTS,
      description: "Layouts every deck can use, whatever its theme.",
    }),
    defaultTheme: Type.Optional({
      ...SlideId,
      description: "The id of the theme each new deck starts with.",
    }),
    fonts: Type.Optional(Type.Array(SlideFont, { maxItems: 20 })),
  },
  strict,
);
export type WorkspaceSlideLibrary = Static<typeof WorkspaceSlideLibrary>;

/** Whose layout it is: the deck's theme's, the company's for every deck, or Dipper's own. */
export type SlideLayoutSource = "theme" | "company" | "dipper";

export interface ResolvedSlideLayout {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly from: SlideLayoutSource;
  /** The layout of Dipper's it takes the place of. */
  readonly overrides?: SlideLayoutName;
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

/** What's wrong when the color is too close to the background for what it draws. */
function lowContrast(what: string, color: string, background: string, need: number): string[] {
  const ratio = contrastRatio(color, background);
  return ratio < need
    ? [
        `${what} ${color} has low contrast (${ratio.toFixed(1)}:1, need ${need.toFixed(1)}:1) against ${background}.`,
      ]
    : [];
}

/** Checks WCAG contrast on explicit theme colors before saving a workspace brand theme. */
export function validateWorkspaceTheme(theme: SlideTheme): string[] {
  const { background, ink, muted, footerColor, series = [], good, bad } = theme;
  const behind = themeColorOrDefault(theme, "background");
  const drawn = [...series, good, bad].filter((each) => each !== undefined);
  return [
    ...(background === undefined && ink === undefined
      ? []
      : lowContrast("Ink color", themeColorOrDefault(theme, "ink"), behind, 4.5)),
    ...(background === undefined || muted === undefined
      ? []
      : lowContrast("Muted text", muted, background, 3)),
    ...(footerColor === undefined ? [] : lowContrast("Footer text", footerColor, behind, 3)),
    ...drawn.flatMap((color) => lowContrast("Chart color", color, behind, 3)),
  ];
}

/** What's wrong with layouts kept together, by what the person calls each. */
function layoutProblems(layouts: readonly WorkspaceSlideLayout[], where = ""): string[] {
  return layouts.flatMap(({ label, elements }) => [
    ...(elements.length === 0 ? [`Layout "${label}"${where} has no elements.`] : []),
    ...(elements.some(
      (each) => each.kind === "image" && each.asset !== undefined && !isBrandFile(each.asset),
    )
      ? [
          `Layout "${label}"${where} has a picture that only one deck keeps. An admin can add it to the brand in a deck's Brand & Layouts panel.`,
        ]
      : []),
  ]);
}

/** Each id a theme's layouts share, since a deck names a layout by its id. */
function repeatedIds({ name, layouts = [] }: WorkspaceSlideTheme): string[] {
  const ids = layouts.map(({ id }) => id);
  const repeated = new Set(ids.filter((id, index) => ids.indexOf(id) !== index));
  return [...repeated].map((id) => `Theme "${name}" has two layouts with the id ${id}.`);
}

const tooMany = ({ name, layouts = [] }: WorkspaceSlideTheme): string[] =>
  layouts.length > MAX_LAYOUTS
    ? [
        `Theme "${name}" can hold ${String(MAX_LAYOUTS)} layouts, and would have ${String(layouts.length)}.`,
      ]
    : [];

/** What in the library is empty or missing, or can't be used by other decks. */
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
  const missing =
    defaultTheme === undefined || themes.some(({ id }) => id === defaultTheme)
      ? []
      : [`No theme has the id ${defaultTheme}, which defaultTheme names.`];
  return [
    ...logos,
    ...(layouts.length > MAX_LAYOUTS
      ? [
          `The company's shared layouts can be ${String(MAX_LAYOUTS)} at most, and there would be ${String(layouts.length)}.`,
        ]
      : []),
    ...layoutProblems(layouts),
    ...themes.flatMap((theme) => [
      ...layoutProblems(theme.layouts ?? [], ` in theme "${theme.name}"`),
      ...repeatedIds(theme),
      ...tooMany(theme),
    ]),
    ...missing,
  ];
}

const defaultThemeOf = ({ themes, defaultTheme }: WorkspaceSlideLibrary) =>
  themes.find(({ id }) => id === defaultTheme);

/** The look a new deck starts with: the company's default theme's, or Dipper's own. */
export const startingTheme = (library: WorkspaceSlideLibrary): SlideTheme =>
  defaultThemeOf(library)?.theme ?? { showSlideNumbers: true };

/** What a new deck holds: one title slide, in the company's default theme and its title layout. */
export function starterSlides(
  title: string,
  library: WorkspaceSlideLibrary = EMPTY_SLIDE_LIBRARY,
): Slides {
  const themeId = defaultThemeOf(library)?.id;
  return {
    version: 1,
    theme: startingTheme(library),
    ...(themeId === undefined ? {} : { themeId }),
    slides: [
      createSlideFromWorkspaceLayout("s1", "title", { library, themeId, title, datasets: [] }),
    ],
  };
}

/** The layouts of the theme the deck uses. None when it records no theme, or one since deleted. */
const themeLayouts = (
  library: WorkspaceSlideLibrary | undefined,
  themeId: string | undefined,
): readonly WorkspaceSlideLayout[] =>
  library?.themes.find(({ id }) => id === themeId)?.layouts ?? [];

/**
 * The layouts a deck can use: its theme's, then the company's shared ones, then Dipper's. One of
 * Dipper's that either has a version of is left out.
 */
export function resolveWorkspaceLayouts(
  library?: WorkspaceSlideLibrary,
  themeId?: string,
): ResolvedSlideLayout[] {
  const own = themeLayouts(library, themeId);
  const shared = library?.layouts ?? [];
  const shownAs =
    (from: SlideLayoutSource) =>
    ({ id, label, description, overrides }: WorkspaceSlideLayout): ResolvedSlideLayout => ({
      ...{ id, label, description, from },
      ...(overrides === undefined ? {} : { overrides }),
    });
  const replaced = new Set(
    [...own, ...shared].flatMap(({ id, overrides }) => [id, ...(overrides ? [overrides] : [])]),
  );
  return [
    ...own.map(shownAs("theme")),
    ...shared.map(shownAs("company")),
    ...SLIDE_LAYOUTS.filter(({ name }) => !replaced.has(name)).map(
      ({ name, label, description }): ResolvedSlideLayout => ({
        ...{ id: name, label, description, from: "dipper" },
      }),
    ),
  ];
}

/** A card that says what goes there, for a chart whose dataset the deck hasn't got. */
const emptyCard = ({ id, at, component }: ComponentElement): SlideElement => ({
  ...{ id, kind: "shape", shape: "rounded", at },
  label: (component.title ?? SLIDE_COMPONENT_WORDS[component.type]).slice(0, 120),
});

const readsOnly = (component: ComponentElement["component"], datasets: readonly string[]) =>
  [component.dataset, compareDataset(component)].every(
    (name) => name === undefined || datasets.includes(name),
  );

/** The element without what a deck with only these datasets can't read, for a person to fill. */
function readable(element: SlideElement, datasets: readonly string[]): SlideElement {
  if (element.kind === "text") {
    return { ...element, content: markMissingTokens(element.content, datasets) };
  }
  return element.kind === "component" && !readsOnly(element.component, datasets)
    ? emptyCard(element)
    : element;
}

function cloneElementsFor(
  elements: readonly SlideElement[],
  slideId: string,
  datasets: readonly string[] | undefined,
): SlideElement[] {
  return elements.map((el, index) => {
    const copy = {
      ...el,
      id: `${idPrefix(slideId)}_el_${String(index + 1)}`,
      at: { ...el.at },
    };
    return datasets === undefined ? copy : readable(copy, datasets);
  });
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

/** The layout by that id, or the last that takes its place, in the theme before the company's. */
function findCustomLayout(
  layoutId: string,
  { library, themeId, from }: LayoutUse,
): WorkspaceSlideLayout | undefined {
  const own = from === undefined || from === "theme" ? themeLayouts(library, themeId) : [];
  const shared = from === undefined || from === "company" ? (library?.layouts ?? []) : [];
  for (const layouts of [own, shared]) {
    const found =
      layouts.findLast(({ id }) => id === layoutId) ??
      layouts.findLast(({ overrides }) => overrides === layoutId);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

interface LayoutUse {
  readonly library?: WorkspaceSlideLibrary | undefined;
  /** The theme the deck records, whose layouts come first. */
  readonly themeId?: string | undefined;
  /** Whose layout is meant, where two share an id. The theme's comes first otherwise. */
  readonly from?: SlideLayoutSource | undefined;
  readonly title?: string | undefined;
  /**
   * The deck's datasets. With them, a chart that reads any other becomes an empty card, and a live
   * number from any other a "…".
   */
  readonly datasets?: readonly string[] | undefined;
}

interface PlacedLayout {
  readonly label?: string | undefined;
  readonly builtIn?: SlideLayoutName | undefined;
  readonly background?: string | undefined;
  readonly elements: SlideElement[];
}

/** What the layout places on a slide, and the layout of Dipper's it is or takes the place of. */
export function layoutElements(
  slideId: string,
  layoutId: string,
  use: LayoutUse = {},
): PlacedLayout | undefined {
  const own = findCustomLayout(layoutId, use);
  const builtIn = SLIDE_LAYOUTS.find(({ name }) => name === (own?.overrides ?? layoutId));
  if (own !== undefined) {
    const elements = cloneElementsFor(own.elements, slideId, use.datasets);
    return { label: own.label, builtIn: builtIn?.name, background: own.background, elements };
  }
  return builtIn === undefined
    ? undefined
    : {
        label: builtIn.label,
        builtIn: builtIn.name,
        elements: buildLayoutElements(builtIn.name, slideId),
      };
}

const placedOn = (...[slideId, layoutId, use]: Parameters<typeof layoutElements>): PlacedLayout =>
  layoutElements(slideId, layoutId, use) ?? { elements: [] };

/** A new slide from a layout of the deck's theme, the company or Dipper, blank if it's gone. */
export function createSlideFromWorkspaceLayout(
  slideId: string,
  layoutId: string,
  use: LayoutUse = {},
): Slide {
  const { label, builtIn, background, elements } = placedOn(slideId, layoutId, use);
  applyTitleText(elements, use.title);
  const title = use.title ?? label;
  return {
    id: slideId,
    ...(builtIn === undefined ? {} : { layout: builtIn }),
    ...(title === undefined ? {} : { title }),
    ...(background === undefined ? {} : { background }),
    elements,
  };
}

/** The library with the layouts of one theme changed, or of the company's when none is named. */
const withLayouts = (
  library: WorkspaceSlideLibrary,
  theme: string | undefined,
  change: (layouts: readonly WorkspaceSlideLayout[]) => WorkspaceSlideLayout[],
): WorkspaceSlideLibrary =>
  theme === undefined
    ? { ...library, layouts: change(library.layouts) }
    : {
        ...library,
        themes: library.themes.map((each) =>
          each.id === theme ? { ...each, layouts: change(each.layouts ?? []) } : each,
        ),
      };

/** Adds layouts to a theme, or for every deck. One with an id there takes that one's place. */
export const addLayouts = (
  library: WorkspaceSlideLibrary,
  added: readonly WorkspaceSlideLayout[],
  theme?: string,
): WorkspaceSlideLibrary =>
  withLayouts(library, theme, (layouts) =>
    added.reduce<WorkspaceSlideLayout[]>(
      (now, layout) =>
        now.some(({ id }) => id === layout.id)
          ? now.map((each) => (each.id === layout.id ? layout : each))
          : [...now, layout],
      [...layouts],
    ),
  );

/** Takes a layout out of a theme, or out of the company's shared ones. */
export const removeLayout = (
  library: WorkspaceSlideLibrary,
  removed: string,
  theme?: string,
): WorkspaceSlideLibrary =>
  withLayouts(library, theme, (layouts) => layouts.filter(({ id }) => id !== removed));

/** The id, or with the first number after it that makes it one not taken. */
export function freeLayoutId(id: string, taken: readonly string[]): string {
  let free = id;
  for (let n = 2; taken.includes(free); n += 1) {
    free = `${id.slice(0, 44)}_${String(n)}`;
  }
  return free;
}

/** Moves shared layouts into a theme. One whose id the theme has takes a new one there. */
export function moveLayouts(
  library: WorkspaceSlideLibrary,
  { layouts: ids, theme }: { readonly layouts: readonly string[]; readonly theme: string },
): WorkspaceSlideLibrary {
  const moving = library.layouts.filter(({ id }) => ids.includes(id));
  const left = ids.reduce((now, id) => removeLayout(now, id), library);
  return withLayouts(left, theme, (layouts) =>
    moving.reduce<WorkspaceSlideLayout[]>(
      (now, layout) => [
        ...now,
        {
          ...layout,
          id: freeLayoutId(
            layout.id,
            now.map(({ id }) => id),
          ),
        },
      ],
      [...layouts],
    ),
  );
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
    ...(slide.background === undefined ? {} : { background: slide.background }),
    elements: slide.elements.map((el) => ({ ...el, at: { ...el.at } })),
  };
}
