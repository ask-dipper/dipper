// Renders typed slide elements on the 1600x900 canvas. Charts, tables and KPIs are Dipper's own
// components, drawn as a dashboard draws them, from the page around the deck (page.ts).
import { ChartColumnIcon, HashIcon, TableIcon } from "lucide-react";
import { useMemo, type CSSProperties, type ReactNode } from "react";
import {
  CUSTOM_CALCULATION,
  isBoldText,
  resolveMetricSegments,
  SLIDE_COMPONENT_WORDS,
  slideComponent,
  type ComponentElement,
  type ImageElement,
  type ShapeElement,
  type Slide,
  type SlideElement,
  type SlideTheme,
  type TextElement,
} from "@dipper/core/browser";
import { cssFontFamily } from "./use-slide-fonts.ts";
import { ComponentView } from "../components/kinds/component.tsx";
import { TextArea } from "../components/text-area.tsx";
import { loadedValue } from "../components/dataset.ts";
import { kpiTitle } from "../components/kpi.tsx";
import { LOADING, type Load } from "../data/load.ts";
import { usePage } from "../page.ts";
import type { SlideImages } from "./slide-images.ts";

export interface SlideRenderContext {
  /** The deck's pictures that have been read, by id. */
  readonly images: SlideImages;
  readonly theme?: SlideTheme | undefined;
  readonly frozenLabel?: string | undefined;
  /** Set for a layout's preview, whose charts and live numbers are drawn empty and read nothing. */
  readonly sample?: boolean | undefined;
}

/** Lowest layer first, as they are drawn. */
export const inLayerOrder = (elements: readonly SlideElement[]): SlideElement[] =>
  elements.toSorted((a, b) => (a.at.z ?? 1) - (b.at.z ?? 1));

export function boxPositionOf(element: SlideElement): CSSProperties {
  return {
    position: "absolute",
    left: `${String(element.at.x)}px`,
    top: `${String(element.at.y)}px`,
    width: `${String(element.at.w)}px`,
    height: `${String(element.at.h)}px`,
    zIndex: element.at.z ?? 1,
  };
}

export function slideBgOf(slide: Slide, context: SlideRenderContext): string {
  return slide.background ?? context.theme?.background ?? "var(--theme-card)";
}

interface ElementViewProps {
  readonly slide: Slide;
  readonly element: SlideElement;
  readonly context: SlideRenderContext;
  readonly editingText: boolean;
  /** Set where a press on a component moves it, so its own controls take none. */
  readonly still?: boolean | undefined;
  readonly onChangeText?: ((content: string) => void) | undefined;
  readonly onStopEditingText?: (() => void) | undefined;
}

const ROLE_SIZE: Readonly<Record<NonNullable<TextElement["role"]>, number>> = {
  eyebrow: 16,
  title: 44,
  subtitle: 24,
  heading: 26,
  body: 20,
  callout: 36,
  footnote: 15,
};

export function themePalette(theme?: SlideTheme): { accent: string; muted: string; ink: string } {
  return {
    accent: theme?.accent ?? "var(--theme-accent-strong)",
    muted: theme?.muted ?? "var(--theme-text-2)",
    ink: theme?.ink ?? "var(--theme-text)",
  };
}

function textColorOf(element: TextElement, theme?: SlideTheme): string {
  if (element.color !== undefined) {
    return element.color;
  }
  const palette = themePalette(theme);
  if (element.role === "eyebrow") {
    return palette.accent;
  }
  if (element.role === "subtitle" || element.role === "footnote") {
    return palette.muted;
  }
  return palette.ink;
}

function letterSpacingOf(role: TextElement["role"]): string | undefined {
  if (role === "eyebrow") {
    return "0.1em";
  }
  return role === "title" ? "-0.02em" : undefined;
}

/** The size the text is drawn at: its own, or its role's. */
export function fontSizeOf(element: TextElement): number {
  if (element.fontSize !== undefined) {
    return element.fontSize;
  }
  return element.role === undefined ? 20 : ROLE_SIZE[element.role];
}

export function fontFamilyValue(spec: string | undefined): string | undefined {
  if (spec === undefined || spec.trim() === "") {
    return undefined;
  }
  return cssFontFamily(spec);
}

/** The font the text is drawn in: its own, or its theme's. */
function textFontFamilyOf(
  { font, role }: TextElement,
  theme: SlideTheme | undefined,
): string | undefined {
  if (font !== undefined) {
    return fontFamilyValue(font);
  }
  const isHeading = role === "title" || role === "heading" || role === "callout";
  return fontFamilyValue(isHeading ? theme?.titleFont : theme?.bodyFont);
}

/** A card's words take the deck's body font, and its numbers the deck's number font. */
function cardFonts(theme: SlideTheme | undefined): CSSProperties {
  const numbers = fontFamilyValue(theme?.numberFont);
  const vars: Record<`--${string}`, string> =
    numbers === undefined ? {} : { "--theme-font-numbers": numbers };
  return { ...vars, fontFamily: fontFamilyValue(theme?.bodyFont) };
}

function textStyle(element: TextElement, theme?: SlideTheme): CSSProperties {
  const role = element.role;
  const display = role === "title" || role === "callout";
  const weight = isBoldText(element) ? 700 : 400;
  return {
    fontFamily: textFontFamilyOf(element, theme),
    fontSize: `${String(fontSizeOf(element))}px`,
    lineHeight: display ? 1.12 : 1.38,
    fontWeight: weight,
    fontStyle: element.italic === true ? "italic" : "normal",
    textAlign: element.align ?? "left",
    letterSpacing: letterSpacingOf(role),
    textTransform: role === "eyebrow" ? "uppercase" : undefined,
    color: textColorOf(element, theme),
    backgroundColor: element.background,
    borderRadius: element.radius === undefined ? undefined : `${String(element.radius)}px`,
    padding: element.background === undefined ? undefined : "12px 16px",
  };
}

/** What a number in a text says while it has no value, by how its dataset's read went. */
function missingWords(load: Load<unknown> | undefined): string | undefined {
  if (load?.state === "loading") {
    return "…";
  }
  if (load?.state === "failed") {
    return load.code === "restricted" ? "Restricted" : "Couldn't load";
  }
  return undefined;
}

function RichTextContent({
  content,
  context,
}: {
  readonly content: string;
  readonly context: SlideRenderContext;
}): ReactNode {
  const { datasets } = usePage();
  const results = useMemo(
    () =>
      Object.fromEntries(
        [...datasets].flatMap(([name, load]) =>
          load.state === "loaded" ? [[name, load.value] as const] : [],
        ),
      ),
    [datasets],
  );
  const { frozenLabel } = context;
  return resolveMetricSegments(content, results).map((segment, index) => {
    if (segment.kind === "text") {
      return <span key={String(index)}>{segment.text}</span>;
    }
    const name = `${segment.dataset}.${segment.field}`;
    if (segment.value === undefined) {
      const load = datasets.get(segment.dataset);
      const words = missingWords(load);
      const message = load?.state === "failed" ? load.message : `No number for ${name}`;
      return (
        <span
          key={String(index)}
          title={message}
          className={
            words === undefined ? "rounded-md bg-destructive/15 px-1 text-destructive" : undefined
          }
        >
          {words ?? segment.raw}
        </span>
      );
    }
    const ungoverned = results[segment.dataset]?.ungoverned !== undefined;
    const status = [
      ungoverned ? CUSTOM_CALCULATION : name,
      ...(frozenLabel === undefined ? [] : [`Frozen ${frozenLabel}`]),
    ].join(" · ");
    return (
      <span
        key={String(index)}
        title={status}
        className="rounded-mark underline decoration-dotted decoration-fg-2/40 underline-offset-4 transition-colors hover:bg-muted/60 tabular-nums"
      >
        {segment.value}
      </span>
    );
  });
}

/** A layout's words, with a mark where each live number goes. */
const sampleWords = (content: string): string =>
  resolveMetricSegments(content, {})
    .map((segment) => (segment.kind === "text" ? segment.text : "…"))
    .join("");

function TextView({
  element,
  context,
  editing,
  onChange,
  onBlur,
}: {
  readonly element: TextElement;
  readonly context: SlideRenderContext;
  readonly editing: boolean;
  readonly onChange?: ((content: string) => void) | undefined;
  readonly onBlur?: (() => void) | undefined;
}): ReactNode {
  const style = textStyle(element, context.theme);
  if (editing && onChange !== undefined) {
    return (
      <TextArea
        aria-label={`Edit ${element.id}`}
        value={element.content}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        onBlur={onBlur}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onBlur?.();
          }
        }}
        autoFocus
        style={style}
        className="h-full w-full resize-none border-0 bg-transparent p-0 outline-none"
      />
    );
  }
  return (
    <div style={style} className="h-full w-full overflow-hidden whitespace-pre-wrap break-words">
      {context.sample === true ? (
        sampleWords(element.content)
      ) : (
        <RichTextContent content={element.content} context={context} />
      )}
    </div>
  );
}

/** A dashboard's text is sized for a screen an arm's length away, so a slide draws it larger. */
const COMPONENT_SCALE = 1.5;

/** The theme's colors under the names charts, tables and KPIs read theirs from. */
function componentVars(theme: SlideTheme = {}): CSSProperties {
  const { background, surface, ink, muted, accent, good, bad, series = [] } = theme;
  const line = (share: number): string | undefined =>
    background === undefined
      ? undefined
      : `color-mix(in srgb, ${muted ?? ink ?? "var(--theme-text-2)"} ${String(share)}%, ${background})`;
  const vars: Record<string, string | undefined> = {
    "--theme-card": background,
    "--theme-popover": background,
    "--theme-sunken": surface,
    "--theme-hover": line(12),
    "--theme-good-bg": background === undefined ? undefined : "transparent",
    "--theme-bad-bg": background === undefined ? undefined : "transparent",
    "--theme-text": ink,
    "--theme-text-2": muted,
    "--theme-text-3": muted,
    "--theme-border": line(25),
    "--theme-border-faint": line(15),
    "--theme-chart-grid": line(18),
    "--theme-accent": accent,
    "--theme-good": good,
    "--theme-bad": bad,
    ...Object.fromEntries(series.map((color, index) => [`--chart-${String(index + 1)}`, color])),
  };
  return Object.fromEntries(Object.entries(vars).filter(([, value]) => value !== undefined));
}

function ComponentCard({
  slide,
  element,
  theme,
  still,
}: {
  readonly slide: Slide;
  readonly element: ComponentElement;
  readonly theme?: SlideTheme | undefined;
  readonly still: boolean;
}): ReactNode {
  const component = slideComponent(slide, element);
  const { datasets } = usePage();
  // A chart's slide says what it shows, but a number alone says nothing without its metric's name.
  const title =
    component.title ??
    (component.type === "kpi"
      ? kpiTitle(component.field, loadedValue(datasets.get(component.dataset) ?? LOADING))
      : undefined);
  return (
    <div
      className={`h-full w-full overflow-hidden rounded-card border border-border bg-card text-card-foreground ${still ? "pointer-events-none" : ""}`}
      data-slide-theme=""
      style={{ ...componentVars(theme), ...cardFonts(theme) }}
    >
      <div
        className="flex origin-top-left flex-col gap-2 p-4"
        style={{
          width: `${String(element.at.w / COMPONENT_SCALE)}px`,
          height: `${String(element.at.h / COMPONENT_SCALE)}px`,
          transform: `scale(${String(COMPONENT_SCALE)})`,
        }}
      >
        {title === undefined ? null : (
          <h2
            className="text-label font-semibold"
            style={{ fontFamily: fontFamilyValue(theme?.titleFont) }}
          >
            {title}
          </h2>
        )}
        <div className="min-h-0 flex-1">
          <ComponentView component={component} />
        </div>
      </div>
    </div>
  );
}

function PlaceholderIcon({
  type,
}: {
  readonly type: ComponentElement["component"]["type"];
}): ReactNode {
  const look = { className: "size-full max-h-28 max-w-28", strokeWidth: 1.25 };
  if (type === "kpi") {
    return <HashIcon {...look} />;
  }
  return type === "table" ? <TableIcon {...look} /> : <ChartColumnIcon {...look} />;
}

/** Where a layout's chart, table or number goes, with its title and what it is. */
function ComponentPlaceholder({
  element: { component },
  theme,
}: {
  readonly element: ComponentElement;
  readonly theme?: SlideTheme | undefined;
}): ReactNode {
  const words = SLIDE_COMPONENT_WORDS[component.type];
  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden rounded-card border border-border bg-card p-6 text-card-foreground"
      data-slide-theme=""
      style={{ ...componentVars(theme), ...cardFonts(theme) }}
    >
      <span className="truncate text-title font-semibold">{component.title ?? words}</span>
      <div className="flex min-h-0 flex-1 items-center justify-center text-fg-3">
        <PlaceholderIcon type={component.type} />
      </div>
    </div>
  );
}

function shapeRadiusOf(element: ShapeElement): string {
  if (element.shape === "pill") {
    return "9999px";
  }
  if (element.radius !== undefined) {
    return `${String(element.radius)}px`;
  }
  return element.shape === "rect" ? "0px" : "var(--theme-radius-card)";
}

function shapeFillOf(element: ShapeElement, theme?: SlideTheme): string {
  if (element.fill !== undefined) {
    return element.fill;
  }
  if (element.shape === "pill") {
    return theme?.accent ?? "var(--theme-accent-tint)";
  }
  return theme?.surface ?? "var(--theme-sunken)";
}

const LINE_SHAPES = new Set<ShapeElement["shape"]>(["line", "divider", "arrow"]);

function LineShapeView({
  element,
  theme,
}: {
  readonly element: ShapeElement;
  readonly theme?: SlideTheme | undefined;
}): ReactNode {
  const stroke = element.stroke ?? element.fill ?? theme?.accent ?? "var(--theme-accent)";
  return (
    <div className="flex h-full w-full items-center">
      <div
        className="w-full"
        style={{
          height: `${String(element.strokeWidth ?? 3)}px`,
          backgroundColor: stroke,
          opacity: element.opacity ?? 1,
        }}
      />
    </div>
  );
}

function ShapeView({
  element,
  theme,
}: {
  readonly element: ShapeElement;
  readonly theme?: SlideTheme | undefined;
}): ReactNode {
  if (LINE_SHAPES.has(element.shape)) {
    return <LineShapeView element={element} theme={theme} />;
  }
  const labelColor = element.shape === "pill" ? "var(--theme-accent-strong)" : "var(--theme-text)";
  return (
    <div
      className="flex h-full w-full items-center justify-center border border-border/70 px-4"
      style={{
        backgroundColor: shapeFillOf(element, theme),
        borderColor: element.stroke,
        borderWidth:
          element.strokeWidth === undefined ? undefined : `${String(element.strokeWidth)}px`,
        borderRadius: shapeRadiusOf(element),
        opacity: element.opacity ?? 1,
      }}
    >
      {element.label !== undefined ? (
        <span className="truncate text-label font-semibold" style={{ color: labelColor }}>
          {element.label}
        </span>
      ) : null}
    </div>
  );
}

function ImageView({
  element,
  images,
}: {
  readonly element: ImageElement;
  readonly images: SlideImages;
}): ReactNode {
  const kept = element.asset === undefined ? undefined : images.get(element.asset);
  const src = kept?.dataUrl ?? element.src;
  if (src === undefined) {
    return (
      <div className="flex h-full w-full items-center justify-center rounded-card border border-dashed border-border bg-muted text-caption text-muted-foreground">
        {element.asset !== undefined && !images.has(element.asset)
          ? "Loading image"
          : "Missing image"}
        : {element.alt}
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={element.alt}
      className="h-full w-full"
      style={{
        objectFit: element.fit ?? "contain",
        borderRadius: element.radius === undefined ? undefined : `${String(element.radius)}px`,
      }}
    />
  );
}

export function SlideElementView({
  slide,
  element,
  context,
  editingText,
  still = false,
  onChangeText,
  onStopEditingText,
}: ElementViewProps): ReactNode {
  switch (element.kind) {
    case "text":
      return (
        <TextView
          element={element}
          context={context}
          editing={editingText}
          onChange={onChangeText}
          onBlur={onStopEditingText}
        />
      );
    case "component":
      return context.sample === true ? (
        <ComponentPlaceholder element={element} theme={context.theme} />
      ) : (
        <ComponentCard slide={slide} element={element} theme={context.theme} still={still} />
      );
    case "shape":
      return <ShapeView element={element} theme={context.theme} />;
    case "image":
      return <ImageView element={element} images={context.images} />;
  }
}
