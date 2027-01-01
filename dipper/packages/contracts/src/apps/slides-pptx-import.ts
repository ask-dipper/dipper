// PowerPoint (.pptx) importer: extracts brand theme, fonts, layouts, slides, datasets, and pictures.
import { MAX_IMAGE_CHARS } from "./slides.ts";
import type {
  ImageElement,
  Slide,
  SlideElement,
  SlideImage,
  SlideTheme,
  Slides,
} from "./slides.ts";
import type { WorkspaceSlideLayout } from "./slides-brand.ts";
import type { SqlDataset } from "./schema.ts";
import {
  attrOf,
  extractParagraphText,
  parseBox,
  parseChartPart,
  parseRels,
  parseShapeElement,
  parseTableFrame,
  parseThemeXml,
  resolveRelPath,
  type ImportedComponent,
  type SlideScale,
} from "./slides-pptx-import-xml.ts";
import { readZipText, unzipArchive } from "./slides-unzip.ts";

interface ImportedPptxSummary {
  readonly slideCount: number;
  readonly layoutCount: number;
  readonly chartCount: number;
  readonly tableCount: number;
  readonly imageCount: number;
  /** Charts, tables and pictures left out, since they can't be read or are too large to keep. */
  readonly skippedCount: number;
  readonly fonts: readonly string[];
}

export interface ImportedPptxDeck {
  readonly title: string;
  readonly theme: SlideTheme;
  readonly layouts: readonly WorkspaceSlideLayout[];
  readonly deck: Slides;
  readonly datasets: Readonly<Record<string, SqlDataset>>;
  /** Each picture, by the id its elements name it with. */
  readonly images: Readonly<Record<string, SlideImage>>;
  readonly summary: ImportedPptxSummary;
}

function encodeBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let bin = "";
  for (const byte of bytes) {
    bin += String.fromCharCode(byte);
  }
  return btoa(bin);
}

function mimeForPath(path: string): string | undefined {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) {
    return "image/png";
  }
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if (lower.endsWith(".svg")) {
    return "image/svg+xml";
  }
  return undefined;
}

function parseSlideScale(presXml: string | undefined): SlideScale {
  const tag = presXml === undefined ? undefined : /<p:sldSz\b[^>]*>/.exec(presXml)?.[0];
  const cx = Number(tag === undefined ? 0 : (attrOf(tag, "cx") ?? 0));
  const cy = Number(tag === undefined ? 0 : (attrOf(tag, "cy") ?? 0));
  return cx > 0 && cy > 0 ? { cx, cy } : { cx: 12192000, cy: 6858000 };
}

function orderedSlidePaths(entries: ReadonlyMap<string, Uint8Array>): string[] {
  const presXml = readZipText(entries, "ppt/presentation.xml") ?? "";
  const presRels = parseRels(readZipText(entries, "ppt/_rels/presentation.xml.rels"));
  const paths: string[] = [];
  for (const match of presXml.matchAll(/<p:sldId\b[^>]*>/g)) {
    const rid = attrOf(match[0], "r:id");
    const target = rid === undefined ? undefined : presRels.get(rid);
    if (target !== undefined) {
      paths.push(resolveRelPath("ppt/presentation.xml", target));
    }
  }
  if (paths.length > 0) {
    return paths;
  }
  return [...entries.keys()]
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

function slideBackgroundHex(slideXml: string): string | undefined {
  const bgBlock = /<p:bg>([\s\S]*?)<\/p:bg>/.exec(slideXml)?.[1];
  const hex =
    bgBlock === undefined
      ? undefined
      : /<a:srgbClr\b[^>]*\bval="([0-9A-Fa-f]{6})"/.exec(bgBlock)?.[1];
  return hex === undefined ? undefined : `#${hex.toLowerCase()}`;
}

function layoutPlaceholderEl(
  spXml: string,
  idx: number,
  elIdx: number,
  scale: SlideScale,
): SlideElement | undefined {
  const box = parseBox(spXml, scale, elIdx);
  if (box === undefined) {
    return undefined;
  }
  const phType = /<p:ph\b[^>]*\btype="([^"]+)"/.exec(spXml)?.[1] ?? "body";
  const isTitle = phType === "title" || phType === "ctrTitle";
  const role = isTitle ? "title" : phType === "subTitle" ? "subtitle" : "body";
  return {
    id: `ly_${String(idx + 1)}_${String(elIdx)}`,
    kind: "text",
    role,
    at: box,
    content: isTitle ? "Slide title" : "Body content",
    ...(isTitle ? { bold: true } : {}),
  };
}

function extractOneLayout(
  xml: string,
  path: string,
  idx: number,
  scale: SlideScale,
): WorkspaceSlideLayout | undefined {
  const cSld = /<p:cSld\b[^>]*>/.exec(xml)?.[0];
  const name =
    (cSld === undefined ? undefined : attrOf(cSld, "name")) ?? `Imported layout ${String(idx + 1)}`;
  const elements: SlideElement[] = [];
  let elIdx = 1;
  for (const spMatch of xml.matchAll(/<p:sp\b[^>]*>([\s\S]*?)<\/p:sp>/g)) {
    const el = layoutPlaceholderEl(spMatch[0], idx, elIdx, scale);
    if (el !== undefined) {
      elements.push(el);
      elIdx += 1;
    }
  }
  if (elements.length === 0) {
    return undefined;
  }
  return {
    id: `imported_layout_${String(idx + 1)}`,
    label: name,
    description: `Extracted from ${path.split("/").pop() ?? "PowerPoint layout"}`,
    elements,
  };
}

function extractLayouts(
  entries: ReadonlyMap<string, Uint8Array>,
  scale: SlideScale,
): WorkspaceSlideLayout[] {
  const layoutPaths = [...entries.keys()]
    .filter((k) => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(k))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const layouts: WorkspaceSlideLayout[] = [];
  layoutPaths.forEach((path, idx) => {
    const xml = readZipText(entries, path);
    const parsed = xml === undefined ? undefined : extractOneLayout(xml, path, idx, scale);
    if (parsed !== undefined) {
      layouts.push(parsed);
    }
  });
  return layouts;
}

interface SlideImportContext {
  readonly entries: ReadonlyMap<string, Uint8Array>;
  readonly scale: SlideScale;
  readonly datasets: Record<string, SqlDataset>;
  readonly images: Record<string, SlideImage>;
  readonly counts: { charts: number; tables: number; images: number; skipped: number };
}

function resolveImageMedia(
  picXml: string,
  slidePath: string,
  rels: ReadonlyMap<string, string>,
  entries: ReadonlyMap<string, Uint8Array>,
): { readonly path: string; readonly raw: Uint8Array; readonly mime: string } | undefined {
  const rid =
    /<asvg:svgBlip\b[^>]*\br:embed="([^"]+)"/.exec(picXml)?.[1] ??
    /<a:blip\b[^>]*\br:embed="([^"]+)"/.exec(picXml)?.[1];
  const target = rid === undefined ? undefined : rels.get(rid);
  if (target === undefined) {
    return undefined;
  }
  const mediaPath = resolveRelPath(slidePath, target);
  const raw = entries.get(mediaPath);
  const mime = mimeForPath(mediaPath);
  return raw === undefined || mime === undefined ? undefined : { path: mediaPath, raw, mime };
}

function parsePicture(
  picXml: string,
  slidePath: string,
  rels: ReadonlyMap<string, string>,
  id: string,
  z: number,
  ctx: SlideImportContext,
): ImageElement | undefined {
  const at = parseBox(picXml, ctx.scale, z);
  const media =
    at === undefined ? undefined : resolveImageMedia(picXml, slidePath, rels, ctx.entries);
  if (at === undefined || media === undefined) {
    return undefined;
  }
  const dataUrl = `data:${media.mime};base64,${encodeBase64(media.raw)}`;
  if (dataUrl.length > MAX_IMAGE_CHARS) {
    ctx.counts.skipped += 1;
    return undefined;
  }
  ctx.counts.images += 1;
  const assetId = `pptx_img_${String(ctx.counts.images)}`;
  ctx.images[assetId] = {
    id: assetId,
    name: media.path.split("/").pop()?.slice(0, 160) ?? assetId,
    dataUrl,
  };
  const cNvPr = /<p:cNvPr\b[^>]*>/.exec(picXml)?.[0];
  const alt = (
    (cNvPr === undefined ? undefined : attrOf(cNvPr, "descr")) ?? "Imported image"
  ).slice(0, 200);
  return { id, kind: "image", at, asset: assetId, alt, fit: "contain" };
}

function parseSlideNotes(
  slidePath: string,
  rels: ReadonlyMap<string, string>,
  entries: ReadonlyMap<string, Uint8Array>,
): string | undefined {
  for (const target of rels.values()) {
    if (target.includes("notesSlide")) {
      const notesPath = resolveRelPath(slidePath, target);
      const notesXml = readZipText(entries, notesPath);
      const text = notesXml === undefined ? "" : extractParagraphText(notesXml);
      return text === "" ? undefined : text;
    }
  }
  return undefined;
}

function parseGraphicFrame(
  frame: string,
  slidePath: string,
  rels: ReadonlyMap<string, string>,
  prefix: string,
  seq: number,
  ctx: SlideImportContext,
): SlideElement | undefined {
  if (/<a:tbl\b/.test(frame)) {
    const dsId = `imported_table_${String(ctx.counts.tables + 1)}`;
    const parsed = parseTableFrame(frame, `${prefix}_tbl${String(seq)}`, dsId, ctx.scale, seq);
    return keptComponent(parsed, dsId, "tables", ctx);
  }
  if (!/<c:chart\b/.test(frame)) {
    return undefined;
  }
  const rid = /<c:chart\b[^>]*\br:id="([^"]+)"/.exec(frame)?.[1];
  const target = rid === undefined ? undefined : rels.get(rid);
  const chartXml =
    target === undefined ? undefined : readZipText(ctx.entries, resolveRelPath(slidePath, target));
  if (chartXml === undefined) {
    return undefined;
  }
  const dsId = `imported_chart_${String(ctx.counts.charts + 1)}`;
  const parsed = parseChartPart(
    frame,
    chartXml,
    `${prefix}_ch${String(seq)}`,
    dsId,
    ctx.scale,
    seq,
  );
  return keptComponent(parsed, dsId, "charts", ctx);
}

/** The component's element, with its rows among the deck's datasets, or a count of one left out. */
function keptComponent(
  parsed: ImportedComponent | undefined,
  dataset: string,
  kind: "charts" | "tables",
  { counts, datasets }: SlideImportContext,
): SlideElement | undefined {
  if (parsed === undefined) {
    counts.skipped += 1;
    return undefined;
  }
  counts[kind] += 1;
  datasets[dataset] = parsed.dataset;
  return parsed.element;
}

function collectSlideElements(
  xml: string,
  slidePath: string,
  rels: ReadonlyMap<string, string>,
  prefix: string,
  ctx: SlideImportContext,
): SlideElement[] {
  const elements: SlideElement[] = [];
  let seq = 1;
  const push = (el: SlideElement | undefined): void => {
    if (el !== undefined) {
      elements.push(el);
      seq += 1;
    }
  };
  for (const m of xml.matchAll(/<p:sp\b[^>]*>([\s\S]*?)<\/p:sp>/g)) {
    push(parseShapeElement(m[0], `${prefix}_el${String(seq)}`, ctx.scale, seq));
  }
  for (const m of xml.matchAll(/<p:graphicFrame\b[^>]*>([\s\S]*?)<\/p:graphicFrame>/g)) {
    push(parseGraphicFrame(m[0], slidePath, rels, prefix, seq, ctx));
  }
  for (const m of xml.matchAll(/<p:pic\b[^>]*>([\s\S]*?)<\/p:pic>/g)) {
    push(parsePicture(m[0], slidePath, rels, `${prefix}_img${String(seq)}`, seq, ctx));
  }
  return elements;
}

function slideTitleFrom(elements: readonly SlideElement[], index: number): string {
  const found = elements.find(
    (e) => e.kind === "text" && (e.role === "title" || e.role === "heading"),
  );
  const line = found?.kind === "text" ? found.content.split("\n")[0]?.slice(0, 120) : undefined;
  return line ?? `Slide ${String(index + 1)}`;
}

function parseOneSlide(
  slidePath: string,
  index: number,
  ctx: SlideImportContext,
): Slide | undefined {
  const xml = readZipText(ctx.entries, slidePath);
  if (xml === undefined) {
    return undefined;
  }
  const relsPath = `${slidePath.replace("ppt/slides/", "ppt/slides/_rels/")}.rels`;
  const rels = parseRels(readZipText(ctx.entries, relsPath));
  const elements = collectSlideElements(xml, slidePath, rels, `s${String(index + 1)}`, ctx);
  const background = slideBackgroundHex(xml);
  const notes = parseSlideNotes(slidePath, rels, ctx.entries);
  return {
    id: `imp_s${String(index + 1)}`,
    title: slideTitleFrom(elements, index),
    ...(background === undefined ? {} : { background }),
    ...(notes === undefined ? {} : { notes }),
    elements,
  };
}

/** Imports a PowerPoint (.pptx) archive into Dipper's theme, layouts, slides, datasets, and pictures. */
export async function importSlidesPptx(bytes: Uint8Array): Promise<ImportedPptxDeck> {
  const entries = await unzipArchive(bytes);
  const presXml = readZipText(entries, "ppt/presentation.xml");
  const coreXml = readZipText(entries, "docProps/core.xml");
  const rawTitle = /<dc:title>([\s\S]*?)<\/dc:title>/.exec(coreXml ?? "")?.[1]?.trim() ?? "";
  const title = rawTitle === "" ? "Imported deck" : rawTitle;
  const theme = parseThemeXml(readZipText(entries, "ppt/theme/theme1.xml"));
  const scale = parseSlideScale(presXml);
  const layouts = extractLayouts(entries, scale);
  const ctx: SlideImportContext = {
    entries,
    scale,
    datasets: {},
    images: {},
    counts: { charts: 0, tables: 0, images: 0, skipped: 0 },
  };
  const slides = orderedSlidePaths(entries)
    .map((path, index) => parseOneSlide(path, index, ctx))
    .filter((s): s is Slide => s !== undefined);
  const fonts = [theme.titleFont, theme.bodyFont].filter((f): f is string => f !== undefined);
  return {
    title,
    theme,
    layouts,
    deck: { version: 1, theme, slides },
    datasets: ctx.datasets,
    images: ctx.images,
    summary: {
      slideCount: slides.length,
      layoutCount: layouts.length,
      chartCount: ctx.counts.charts,
      tableCount: ctx.counts.tables,
      imageCount: ctx.counts.images,
      skippedCount: ctx.counts.skipped,
      fonts: [...new Set(fonts)],
    },
  };
}
