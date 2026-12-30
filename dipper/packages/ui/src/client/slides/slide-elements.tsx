// Renders typed slide elements on the 1600x900 canvas (text, chart, number, table, shape, image).
import type { CSSProperties, ReactNode } from "react";
import {
  resolveMetricSegments,
  type BrandAsset,
  type ImageElement,
  type NumberElement,
  type ShapeElement,
  type SlideElement,
  type SlideTheme,
  type TableElement,
  type TextElement,
} from "@dipper/core/browser";
import { TextArea } from "../components/text-area.tsx";
import { SlideChart, type SlideDatasetTable } from "./slide-chart.tsx";

export interface SlideRenderContext {
  readonly datasets: Readonly<Record<string, SlideDatasetTable>>;
  readonly assets: Readonly<Record<string, BrandAsset>>;
  readonly theme?: SlideTheme | undefined;
  readonly frozenLabel?: string | undefined;
}

interface ElementViewProps {
  readonly element: SlideElement;
  readonly context: SlideRenderContext;
  readonly editingText: boolean;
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

function themePalette(theme?: SlideTheme): { accent: string; muted: string; ink: string } {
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

function fontSizeStyle(element: TextElement): number {
  if (element.fontSize !== undefined) {
    return element.fontSize;
  }
  return element.role === undefined ? 20 : ROLE_SIZE[element.role];
}

function textFontFamilyOf(role: TextElement["role"], theme?: SlideTheme): string | undefined {
  const isHeading = role === "title" || role === "heading" || role === "callout";
  return isHeading ? theme?.titleFont : theme?.bodyFont;
}

function textStyle(element: TextElement, theme?: SlideTheme): CSSProperties {
  const role = element.role;
  const display = role === "title" || role === "callout";
  const weight = element.bold === true || role === "title" ? 700 : 400;
  return {
    fontFamily: textFontFamilyOf(role, theme),
    fontSize: `${String(fontSizeStyle(element))}px`,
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

function RichTextContent({
  content,
  context,
}: {
  readonly content: string;
  readonly context: SlideRenderContext;
}): ReactNode {
  const segments = resolveMetricSegments(content, context.datasets);
  const status =
    context.frozenLabel === undefined ? "Live governed metric" : `Frozen (${context.frozenLabel})`;
  return segments.map((segment, index) => {
    if (segment.kind === "text") {
      return <span key={String(index)}>{segment.text}</span>;
    }
    if (segment.missing) {
      return (
        <span
          key={String(index)}
          title={`Missing metric: ${segment.dataset}.${segment.field}`}
          className="rounded-md bg-destructive/15 px-1 text-destructive"
        >
          {segment.raw}
        </span>
      );
    }
    return (
      <span
        key={String(index)}
        title={`${segment.dataset}.${segment.field} · ${status}`}
        className="rounded-mark underline decoration-dotted decoration-fg-2/40 underline-offset-4 transition-colors hover:bg-muted/60 tabular-nums"
      >
        {segment.value}
      </span>
    );
  });
}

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
      <RichTextContent content={element.content} context={context} />
    </div>
  );
}

function deltaColorOf(element: NumberElement): string {
  if (element.positive === undefined) {
    return "var(--theme-text-2)";
  }
  const isGood = element.better === "lower" ? !element.positive : element.positive;
  return isGood ? "var(--theme-good)" : "var(--theme-bad)";
}

function resolveNumberValue(element: NumberElement, data: SlideDatasetTable | undefined): string {
  const row = data?.rows[0];
  const val = row === undefined || element.measure === undefined ? undefined : row[element.measure];
  return val === undefined ? (element.value ?? "—") : String(val);
}

function NumberView({
  element,
  data,
  theme,
}: {
  readonly element: NumberElement;
  readonly data: SlideDatasetTable | undefined;
  readonly theme?: SlideTheme | undefined;
}): ReactNode {
  const raw = resolveNumberValue(element, data);
  return (
    <div
      className="flex h-full w-full flex-col justify-between rounded-card border border-border bg-card p-7"
      style={{ fontFamily: theme?.bodyFont }}
    >
      <div className="text-lead font-medium text-fg-2">{element.label}</div>
      <div
        className="text-display font-bold tracking-tight text-foreground tabular-nums"
        style={{ fontFamily: theme?.numberFont ?? theme?.titleFont }}
      >
        {raw}
      </div>
      <div className="flex items-center justify-between gap-3">
        {element.delta !== undefined ? (
          <span
            className="text-lead font-semibold tabular-nums"
            style={{ color: deltaColorOf(element) }}
          >
            {element.delta}
          </span>
        ) : (
          <span />
        )}
        {element.footnote !== undefined ? (
          <span className="text-caption text-muted-foreground">{element.footnote}</span>
        ) : null}
      </div>
    </div>
  );
}

function TableView({
  element,
  data,
}: {
  readonly element: TableElement;
  readonly data: SlideDatasetTable | undefined;
}): ReactNode {
  const columns = element.columns ?? data?.columns ?? [];
  const rows = (data?.rows ?? []).slice(0, element.maxRows ?? 8);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden rounded-card border border-border bg-card p-6">
      {element.title !== undefined ? (
        <div className="mb-4 text-title font-semibold text-foreground">{element.title}</div>
      ) : null}
      {rows.length === 0 ? (
        <div className="flex flex-1 items-center justify-center text-body text-muted-foreground">
          Dataset “{element.dataset}” has no rows yet.
        </div>
      ) : (
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-border">
              {columns.map((column) => (
                <th key={column} className="px-3 py-2.5 text-label font-semibold text-fg-2">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr
                key={String(rowIndex)}
                className="border-b border-border/50 last:border-b-0"
                style={
                  element.highlightRow === rowIndex
                    ? { backgroundColor: "var(--theme-accent-tint)" }
                    : undefined
                }
              >
                {columns.map((column) => (
                  <td
                    key={column}
                    className="px-3 py-2.5 align-top text-body text-foreground tabular-nums"
                  >
                    {String(row[column] ?? "")}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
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
  assets,
}: {
  readonly element: ImageElement;
  readonly assets: Readonly<Record<string, BrandAsset>>;
}): ReactNode {
  const asset = element.asset === undefined ? undefined : assets[element.asset];
  const src = asset?.dataUrl ?? element.src;
  if (src === undefined) {
    return (
      <div className="flex h-full w-full items-center justify-center rounded-card border border-dashed border-border bg-muted text-caption text-muted-foreground">
        Missing image: {element.alt}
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
  element,
  context,
  editingText,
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
    case "chart":
      return <SlideChart element={element} data={context.datasets[element.dataset]} />;
    case "number":
      return (
        <NumberView
          element={element}
          data={element.dataset === undefined ? undefined : context.datasets[element.dataset]}
          theme={context.theme}
        />
      );
    case "table":
      return <TableView element={element} data={context.datasets[element.dataset]} />;
    case "shape":
      return <ShapeView element={element} theme={context.theme} />;
    case "image":
      return <ImageView element={element} assets={context.assets} />;
  }
}
