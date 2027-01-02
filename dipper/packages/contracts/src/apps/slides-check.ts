// Pure automated layout & visual QA checks for slide decks (concept/slides.md#visual-checks-before-showing-a-draft).
import {
  MIN_READABLE_FONT_SIZE,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  type ShapeElement,
  type Slide,
  type SlideBox,
  type SlideCheckIssue,
  type SlideElement,
  type SlideTheme,
  type Slides,
  type TextElement,
} from "./slides.ts";
import { extractMetricTokens } from "./slides-tokens.ts";

const DEFAULT_FONT_SIZE: Readonly<Record<NonNullable<TextElement["role"]>, number>> = {
  eyebrow: 16,
  title: 44,
  subtitle: 24,
  heading: 26,
  body: 20,
  callout: 36,
  footnote: 15,
};

function fontSizeOf(element: TextElement): number {
  return element.fontSize ?? (element.role === undefined ? 20 : DEFAULT_FONT_SIZE[element.role]);
}

function isOutOfBounds(box: SlideBox): boolean {
  return box.x < 0 || box.y < 0 || box.x + box.w > SLIDE_WIDTH || box.y + box.h > SLIDE_HEIGHT;
}

function estimateTextOverflow(element: TextElement): boolean {
  const size = fontSizeOf(element);
  const charsPerLine = Math.max(1, Math.floor((element.at.w - 16) / (size * 0.56)));
  const lineHeight = size * 1.38;
  const paragraphs = element.content.split("\n");
  let lines = 0;
  for (const paragraph of paragraphs) {
    lines += Math.max(1, Math.ceil(paragraph.length / charsPerLine));
  }
  return lines * lineHeight > element.at.h + size * 0.5;
}

function isForegroundElement(element: SlideElement): boolean {
  return element.kind !== "shape";
}

function overlapArea(a: SlideBox, b: SlideBox): number {
  const x = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const y = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return x > 4 && y > 4 ? x * y : 0;
}

function channelLuminance(hexPair: string): number {
  const value = Number.parseInt(hexPair, 16) / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const r = channelLuminance(hex.slice(1, 3));
  const g = channelLuminance(hex.slice(3, 5));
  const b = channelLuminance(hex.slice(5, 7));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(foreground: string, background: string): number {
  const l1 = relativeLuminance(foreground);
  const l2 = relativeLuminance(background);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/** The shapes that are only a line, which nothing is drawn on. */
const LINES = new Set<ShapeElement["shape"]>(["line", "divider", "arrow"]);

const contains = (outer: SlideBox, inner: SlideBox): boolean =>
  outer.x <= inner.x &&
  outer.y <= inner.y &&
  outer.x + outer.w >= inner.x + inner.w &&
  outer.y + outer.h >= inner.y + inner.h;

/** Lowest layer first, as the page draws them. */
const layersOf = (elements: readonly SlideElement[]): SlideElement[] =>
  elements.toSorted((a, b) => (a.at.z ?? 1) - (b.at.z ?? 1));

/** The color the shape is filled with, or undefined when only the workspace's theme says. */
const fillOf = ({ fill, shape }: ShapeElement, theme: SlideTheme): string | undefined =>
  fill ?? (shape === "pill" ? theme.accent : theme.surface);

/** Whether the element can be behind the text. Other text, a line and a clear shape never hide what is. */
const isBehind = (element: SlideElement, text: TextElement): boolean =>
  overlapArea(element.at, text.at) > 0 &&
  element.kind !== "text" &&
  (element.kind !== "shape" || (!LINES.has(element.shape) && element.opacity !== 0));

/** The one color the element shows, or undefined for a picture, a chart or a see-through shape. */
const colorOf = (element: SlideElement, theme: SlideTheme): string | undefined =>
  element.kind === "shape" && (element.opacity ?? 1) === 1 ? fillOf(element, theme) : undefined;

/**
 * Each color the text may be drawn on, or none when that can't be told: a picture or a chart behind
 * it, a see-through shape, or a color only the workspace's theme knows.
 */
function surfacesBehind(text: TextElement, slide: Slide, theme: SlideTheme): readonly string[] {
  if (text.background !== undefined) {
    return [text.background];
  }
  const layers = layersOf(slide.elements);
  const below = layers
    .slice(0, layers.indexOf(text))
    .filter((element) => isBehind(element, text))
    .toReversed();
  const covers = below.findIndex((element) => contains(element.at, text.at));
  const colors =
    covers === -1
      ? [...below.map((each) => colorOf(each, theme)), slide.background ?? theme.background]
      : below.slice(0, covers + 1).map((each) => colorOf(each, theme));
  const known = colors.filter((color) => color !== undefined);
  return known.length === colors.length ? known : [];
}

function checkTextElement(
  slideId: string,
  element: TextElement,
  /** The colors it may be drawn on. */
  surfaces: readonly string[],
): SlideCheckIssue[] {
  const issues: SlideCheckIssue[] = [];
  const size = fontSizeOf(element);
  if (size < MIN_READABLE_FONT_SIZE) {
    issues.push({
      slideId,
      elementId: element.id,
      severity: "warning",
      code: "small_text",
      message: `Text "${element.id}" is ${String(size)}px; keep slide text at least ${String(MIN_READABLE_FONT_SIZE)}px.`,
    });
  }
  if (estimateTextOverflow(element)) {
    issues.push({
      slideId,
      elementId: element.id,
      severity: "warning",
      code: "text_overflow",
      message: `Text "${element.id}" likely overflows its box (${String(Math.round(element.at.w))}×${String(Math.round(element.at.h))}).`,
    });
  }
  const { color } = element;
  // Where it may be on any of several, it is faint for certain only when it is on all of them.
  const [bg] = surfaces;
  if (
    color !== undefined &&
    bg !== undefined &&
    surfaces.every((surface) => contrastRatio(color, surface) < 4.5)
  ) {
    issues.push({
      slideId,
      elementId: element.id,
      severity: "warning",
      code: "low_contrast",
      message: `Text "${element.id}" has low contrast against ${bg}.`,
    });
  }
  return issues;
}

/**
 * The columns a text's tokens can name in a dataset: undefined when the deck has no such dataset,
 * and null when nobody can say until it runs, as for a derived one.
 */
export type SlideColumns = (dataset: string) => readonly string[] | null | undefined;

function checkTokenRefs(
  slideId: string,
  element: TextElement,
  columnsOf: SlideColumns,
): SlideCheckIssue[] {
  return extractMetricTokens(element.content).flatMap(({ raw, dataset, field }) => {
    const columns = columnsOf(dataset);
    if (columns === null || columns?.includes(field) === true) {
      return [];
    }
    return {
      slideId,
      elementId: element.id,
      severity: "error" as const,
      code: "missing_data" as const,
      message:
        columns === undefined
          ? `Text "${element.id}" reads ${raw}, but the deck has no dataset ${dataset}.`
          : `Text "${element.id}" reads ${raw}, but dataset ${dataset} has no column ${field}. Its columns are: ${columns.join(", ")}.`,
    };
  });
}

const isLinked = (src: string | undefined): boolean => /^https?:/iu.test(src ?? "");

function checkElement(
  slide: Slide,
  element: SlideElement,
  theme: SlideTheme,
  columnsOf: SlideColumns,
): SlideCheckIssue[] {
  const slideId = slide.id;
  const issues: SlideCheckIssue[] = [];
  if (isOutOfBounds(element.at)) {
    issues.push({
      slideId,
      elementId: element.id,
      severity: "error",
      code: "out_of_bounds",
      message: `Element "${element.id}" extends outside the ${String(SLIDE_WIDTH)}×${String(SLIDE_HEIGHT)} canvas.`,
    });
  }
  if (element.kind === "text") {
    issues.push(
      ...checkTextElement(slideId, element, surfacesBehind(element, slide, theme)),
      ...checkTokenRefs(slideId, element, columnsOf),
    );
  }
  if (element.kind === "image" && element.asset === undefined && element.src === undefined) {
    issues.push({
      slideId,
      elementId: element.id,
      severity: "error",
      code: "missing_image",
      message: `Image "${element.id}" needs either an asset ID or a src URL.`,
    });
  }
  if (element.kind === "image" && element.asset === undefined && isLinked(element.src)) {
    issues.push({
      slideId,
      elementId: element.id,
      severity: "warning",
      code: "missing_image",
      message: `Image "${element.id}" links to a picture on the web, so it is blank in screenshots and downloaded files. Copy it into the deck with app.slides.images.fetch and set asset in place of src.`,
    });
  }
  return issues;
}

function checkOverlaps(slide: Slide): SlideCheckIssue[] {
  const issues: SlideCheckIssue[] = [];
  const items = slide.elements.filter(isForegroundElement);
  for (let i = 0; i < items.length; i += 1) {
    const first = items[i];
    if (first === undefined) {
      continue;
    }
    for (let j = i + 1; j < items.length; j += 1) {
      const second = items[j];
      if (second !== undefined && overlapArea(first.at, second.at) > 0) {
        issues.push({
          slideId: slide.id,
          elementId: first.id,
          otherElementId: second.id,
          severity: "warning",
          code: "element_overlap",
          message: `Elements "${first.id}" and "${second.id}" overlap on slide "${slide.id}".`,
        });
      }
    }
  }
  return issues;
}

/** Runs static layout, overflow, overlap, contrast, and binding checks on one slide. */
function checkSlide(slide: Slide, theme: SlideTheme, columnsOf: SlideColumns): SlideCheckIssue[] {
  return [
    ...slide.elements.flatMap((element) => checkElement(slide, element, theme, columnsOf)),
    ...checkOverlaps(slide),
  ];
}

/**
 * Runs the layout and visual checks across a deck. Without `columnsOf`, as in the browser, the
 * text's tokens aren't checked. bindings.ts (core) checks its components like any app's.
 */
export function checkSlideDeck(
  deck: Slides,
  columnsOf: SlideColumns = () => null,
): SlideCheckIssue[] {
  return deck.slides.flatMap((slide) => checkSlide(slide, deck.theme ?? {}, columnsOf));
}
