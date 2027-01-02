// Native widescreen (16:9, 13.333" x 7.5") PowerPoint (.pptx) exporter for Dipper Slides.
import {
  changeOf,
  columnAsSet,
  columnLabel,
  COMPARES,
  comparedValue,
  compareSource,
  formatSingle,
  primaryFontFamily,
  resolveMetricSegments,
  singleFormat,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  type App,
  type Change,
  type ComponentElement,
  type DatasetResult,
  type ShapeElement,
  type Slide,
  type SlideComponent,
  type SlideImage,
  type SlideLogo,
  type SlideResults,
  type Slides,
  type TextElement,
  isBoldText,
} from "@dipper/contracts";
import type { SlotMap } from "../../theme/result.ts";
import type { Palette } from "../../theme/palette.ts";
import {
  buildChartFrameXml,
  buildChartPartXml,
  buildTableFrameXml,
  plotOf,
  type PlacedElement,
} from "./charts.ts";
import { buildEmbeddedImage, logoElement } from "./media.ts";
import {
  buildScaffoldEntries,
  EMU_PER_PX,
  GRP_SP_PR,
  hexOf,
  NS_A,
  NS_OD,
  NS_P,
  NS_REL,
  paletteOf,
  XML_DECL,
  xfrmXml,
  xmlEscape,
  type PptxPalette,
} from "./scaffold.ts";
import { buildZip, textZipEntry, type ZipEntry } from "./zip.ts";

type Kpi = Extract<SlideComponent, { readonly type: "kpi" }>;

// 1600px logical canvas maps to 13.333" (960pt), so 1 canvas px = 0.60 pt.
const PX_TO_PT = 0.6;

const ROLE_PT: Readonly<Record<NonNullable<TextElement["role"]>, number>> = {
  eyebrow: 10,
  title: 24,
  subtitle: 14,
  heading: 16,
  body: 12,
  callout: 22,
  footnote: 10,
};

/** The text with its tokens written out. One the person can't see shows a dash, as on the page. */
const resolvePlainText = (content: string, results: SlideResults): string =>
  resolveMetricSegments(content, results)
    .map((seg) => (seg.kind === "text" ? seg.text : (seg.value ?? "–")))
    .join("");

function alignAttr(align?: "left" | "center" | "right"): string {
  return align === "center" ? "ctr" : align === "right" ? "r" : "l";
}

interface ParaStyle {
  readonly size: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly colorHex: string;
  readonly font: string;
  readonly align: string;
  readonly spcAft?: number | undefined;
}

function paragraphsXml(text: string, style: ParaStyle): string {
  const spcAft =
    style.spcAft === undefined
      ? ""
      : `<a:spcAft><a:spcPts val="${String(style.spcAft)}"/></a:spcAft>`;
  return text
    .split("\n")
    .map((line) => {
      const rPr = `<a:rPr lang="en-US" sz="${String(style.size)}" b="${style.bold ? "1" : "0"}" i="${style.italic ? "1" : "0"}"><a:solidFill><a:srgbClr val="${style.colorHex}"/></a:solidFill><a:latin typeface="${xmlEscape(style.font)}"/></a:rPr>`;
      return `<a:p><a:pPr algn="${style.align}">${spcAft}</a:pPr><a:r>${rPr}<a:t>${xmlEscape(line)}</a:t></a:r></a:p>`;
    })
    .join("");
}

const HEADING_ROLES = new Set(["title", "heading", "callout"]);
const MUTED_ROLES = new Set(["subtitle", "footnote"]);

function textColorOf(el: TextElement, pal: PptxPalette): string {
  const role = el.role ?? "body";
  const fallback = role === "eyebrow" ? pal.accent : MUTED_ROLES.has(role) ? pal.muted : pal.ink;
  return hexOf(el.color, fallback);
}

/** The roles PowerPoint shows bold, as well as a title, unless the text says otherwise. */
const BOLD_ROLES = new Set(["eyebrow", "heading"]);

function textShapeXml(
  shapeId: number,
  el: TextElement,
  results: SlideResults,
  pal: PptxPalette,
): string {
  const role = el.role ?? "body";
  const pt = el.fontSize !== undefined ? Math.round(el.fontSize * PX_TO_PT) : ROLE_PT[role];
  const fill =
    el.background === undefined
      ? "<a:noFill/>"
      : `<a:solidFill><a:srgbClr val="${hexOf(el.background, pal.surface)}"/></a:solidFill>`;
  const body = paragraphsXml(resolvePlainText(el.content, results), {
    size: Math.max(900, pt * 100),
    bold: isBoldText(el) || (el.bold === undefined && BOLD_ROLES.has(role)),
    italic: el.italic === true,
    colorHex: textColorOf(el, pal),
    font:
      el.font !== undefined
        ? primaryFontFamily(el.font)
        : HEADING_ROLES.has(role)
          ? pal.titleFont
          : pal.bodyFont,
    align: alignAttr(el.align),
    spcAft: role === "body" ? 400 : undefined,
  });
  return `<p:sp><p:nvSpPr><p:cNvPr id="${String(shapeId)}" name="${xmlEscape(el.id)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${xfrmXml("a", el.at)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill}<a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr lIns="24000" tIns="12000" rIns="24000" bIns="12000" wrap="square"/><a:lstStyle/>${body}</p:txBody></p:sp>`;
}

function shapeGeom(shape: ShapeElement["shape"]): { readonly geom: string; readonly av: string } {
  switch (shape) {
    case "rounded":
      return { geom: "roundRect", av: '<a:avLst><a:gd name="adj" fmla="val 5000"/></a:avLst>' };
    case "pill":
      return { geom: "roundRect", av: '<a:avLst><a:gd name="adj" fmla="val 50000"/></a:avLst>' };
    case "arrow":
      return { geom: "rightArrow", av: "<a:avLst/>" };
    case "rect":
    case "line":
    case "divider":
      return { geom: "rect", av: "<a:avLst/>" };
  }
}

/** A color, as clear as the page draws it. */
function fillXml(hex: string, opacity = 1): string {
  const color =
    opacity === 1
      ? `<a:srgbClr val="${hex}"/>`
      : `<a:srgbClr val="${hex}"><a:alpha val="${String(Math.round(opacity * 100_000))}"/></a:srgbClr>`;
  return `<a:solidFill>${color}</a:solidFill>`;
}

/** What a shape is filled and edged with, and where it is. A line lies halfway down its box. */
function shapeLook(el: ShapeElement, pal: PptxPalette) {
  const { shape, at, fill, stroke, strokeWidth, opacity } = el;
  if (shape === "line" || shape === "divider" || shape === "arrow") {
    const h = strokeWidth ?? LINE_PX;
    const color = hexOf(stroke ?? fill, pal.accent);
    return {
      at: shape === "arrow" ? at : { ...at, y: at.y + (at.h - h) / 2, h },
      fill: fillXml(color, opacity),
      edge: `<a:ln><a:noFill/></a:ln>`,
    };
  }
  return {
    at,
    fill: fillXml(hexOf(fill, shape === "pill" ? pal.accent : pal.surface), opacity),
    edge:
      stroke === undefined
        ? `<a:ln><a:noFill/></a:ln>`
        : `<a:ln w="${String(Math.round((strokeWidth ?? 1) * EMU_PER_PX))}">${fillXml(hexOf(stroke, pal.border), opacity)}</a:ln>`,
  };
}

/** How thick a line is when the deck doesn't say, as on the page. */
const LINE_PX = 3;

function shapeXml(shapeId: number, el: ShapeElement, pal: PptxPalette): string {
  const { geom, av } = shapeGeom(el.shape);
  const { at, fill, edge } = shapeLook(el, pal);
  const label =
    el.label === undefined
      ? '<a:p><a:endParaRPr lang="en-US"/></a:p>'
      : paragraphsXml(el.label, {
          size: 1100,
          bold: true,
          italic: false,
          colorHex: el.shape === "pill" ? "FFFFFF" : pal.ink,
          font: pal.bodyFont,
          align: "ctr",
        });
  return `<p:sp><p:nvSpPr><p:cNvPr id="${String(shapeId)}" name="${xmlEscape(el.id)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrmXml("a", at)}<a:prstGeom prst="${geom}">${av}</a:prstGeom>${fill}${edge}</p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/>${label}</p:txBody></p:sp>`;
}

const ARROWS = { up: "▲ ", down: "▼ ", none: "" } as const;

/** The value a KPI compares with: its own earlier period's, or that of what its compare names. */
function previousOf(component: Kpi, result: DatasetResult, results: SlideResults): unknown {
  const source = compareSource(component);
  if (source === undefined) {
    return result.comparison?.rows[0]?.[component.field];
  }
  const rows = "dataset" in source ? results[source.dataset]?.current.rows : undefined;
  return comparedValue(source, rows ?? []);
}

const againstOf = ({ compare }: Kpi, { comparison }: DatasetResult): string | undefined =>
  compare?.label ??
  COMPARES.find((each) => each.value === comparison?.compare)?.label.toLowerCase();

/** What a KPI's value changed by, and what from, as its tile on the page says it. */
function kpiChangeOf(
  component: Kpi,
  result: DatasetResult,
  results: SlideResults,
): { readonly change: Change; readonly against: string } | undefined {
  const { field } = component;
  const column = result.columns.find(({ name }) => name === field);
  const value = result.current.rows[0]?.[field];
  if (column === undefined || typeof value !== "number") {
    return undefined;
  }
  const previous = previousOf(component, result, results);
  const change = changeOf(
    columnAsSet(column, component),
    value,
    typeof previous === "number" ? previous : null,
  );
  const against = againstOf(component, result);
  return change === null || against === undefined ? undefined : { change, against };
}

function kpiCardXml(
  shapeId: number,
  el: PlacedElement,
  component: Kpi,
  { result, results }: { readonly result: DatasetResult; readonly results: SlideResults },
  pal: PptxPalette,
): string {
  const column = result.columns.find(({ name }) => name === component.field);
  const label = component.title ?? (column === undefined ? component.field : columnLabel(column));
  const value = result.current.rows[0]?.[component.field];
  const written =
    column === undefined
      ? "–"
      : formatSingle(value, column, singleFormat(value, column.format, component.format));
  const compared = kpiChangeOf(component, result, results);
  const tone = compared?.change.verdict ?? "neutral";
  const body = [
    paragraphsXml(label, {
      size: 1100,
      bold: false,
      italic: false,
      colorHex: pal.muted,
      font: pal.bodyFont,
      align: "l",
      spcAft: 300,
    }),
    paragraphsXml(written, {
      size: 2800,
      bold: true,
      italic: false,
      colorHex: pal.ink,
      font: pal.valueFont,
      align: "l",
      spcAft: 250,
    }),
    compared === undefined
      ? ""
      : paragraphsXml(
          `${ARROWS[compared.change.direction]}${compared.change.text} vs. ${compared.against}`,
          {
            size: 1100,
            bold: true,
            italic: false,
            colorHex: tone === "neutral" ? pal.muted : pal[tone],
            font: pal.bodyFont,
            align: "l",
          },
        ),
  ].join("");
  return cardXml(shapeId, el, body, pal);
}

function cardXml(shapeId: number, el: PlacedElement, body: string, pal: PptxPalette): string {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${String(shapeId)}" name="${xmlEscape(el.id)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrmXml("a", el.at)}<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 6000"/></a:avLst></a:prstGeom><a:solidFill><a:srgbClr val="${pal.surface}"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="${pal.border}"/></a:solidFill></a:ln></p:spPr><p:txBody><a:bodyPr lIns="160000" tIns="130000" rIns="160000" bIns="120000" anchor="ctr" wrap="square"/><a:lstStyle/>${body}</p:txBody></p:sp>`;
}

/** Stands where a component would, and says why it has nothing to show. */
const noteXml = (
  shapeId: number,
  {
    el,
    title,
    note,
  }: { readonly el: PlacedElement; readonly title?: string | undefined; readonly note: string },
  pal: PptxPalette,
): string =>
  cardXml(
    shapeId,
    el,
    paragraphsXml(title === undefined ? note : `${title}\n${note}`, {
      size: 1100,
      bold: false,
      italic: false,
      colorHex: pal.muted,
      font: pal.bodyFont,
      align: "ctr",
    }),
    pal,
  );

function footerShapesXml(
  shapeId: number,
  { slideNum, totalSlides, deck, pal }: SlideBuildState,
  /** The width a logo in the same corner takes. */
  taken: { readonly left: number; readonly right: number },
): string[] {
  if (slideNum === 1) {
    return [];
  }
  const out: string[] = [];
  const { footerSize, footerColor } = deck.theme ?? {};
  // A larger footer grows upward, as on the page.
  const h = footerSize === undefined ? 28 : Math.max(28, Math.ceil(footerSize * 1.4));
  const footerY = SLIDE_HEIGHT - 16 - h;
  const look = {
    size: footerSize === undefined ? 950 : Math.round(footerSize * PX_TO_PT * 100),
    bold: false,
    italic: false,
    colorHex: hexOf(footerColor, pal.muted),
    font: pal.bodyFont,
  };
  if (deck.theme?.footer !== undefined && deck.theme.footer.trim() !== "") {
    const body = paragraphsXml(deck.theme.footer, { ...look, align: "l" });
    out.push(
      `<p:sp><p:nvSpPr><p:cNvPr id="${String(shapeId)}" name="deck_footer"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${xfrmXml("a", { x: 72 + taken.left, y: footerY, w: 700, h })}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0"/><a:lstStyle/>${body}</p:txBody></p:sp>`,
    );
  }
  if (deck.theme?.showSlideNumbers === true) {
    const body = paragraphsXml(`${String(slideNum)} / ${String(totalSlides)}`, {
      ...look,
      align: "r",
    });
    out.push(
      `<p:sp><p:nvSpPr><p:cNvPr id="${String(shapeId + 1)}" name="deck_page_num"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${xfrmXml("a", { x: SLIDE_WIDTH - 192 - taken.right, y: footerY, w: 120, h })}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0"/><a:lstStyle/>${body}</p:txBody></p:sp>`,
    );
  }
  return out;
}

interface SlideBuildState {
  readonly deck: Slides;
  readonly slide: Slide;
  readonly slideNum: number;
  readonly totalSlides: number;
  readonly reads: DeckReads;
  readonly pal: PptxPalette;
  readonly chartCounter: { count: number };
  readonly mediaCounter: { count: number };
}

interface BuiltSlide {
  readonly slideXml: string;
  readonly relsXml: string;
  readonly notesXml: string | undefined;
  readonly extraEntries: readonly ZipEntry[];
  readonly chartPaths: readonly string[];
  readonly mediaExts: readonly string[];
}

interface SlideAcc {
  readonly shapes: string[];
  readonly rels: string[];
  readonly extraEntries: ZipEntry[];
  readonly chartPaths: string[];
  readonly mediaExts: string[];
  relId: number;
}

/** The rows a component shows, or why there are none to show. */
function shownRows(
  { component }: ComponentElement,
  { results, problems = {} }: DeckReads,
): { readonly result: DatasetResult } | { readonly note: string } {
  const { dataset } = component;
  const result = Object.hasOwn(results, dataset) ? results[dataset] : undefined;
  if (result === undefined) {
    return { note: problems[dataset] ?? "These numbers can't be read." };
  }
  return result.current.rows.length === 0 ? { note: "No data" } : { result };
}

function appendComponent(
  el: ComponentElement,
  shapeId: number,
  { reads, pal, chartCounter }: SlideBuildState,
  acc: SlideAcc,
): void {
  const { component } = el;
  const { results, datasets = {}, slotMap = {} } = reads;
  const shown = shownRows(el, reads);
  if ("note" in shown) {
    acc.shapes.push(noteXml(shapeId, { el, title: component.title, note: shown.note }, pal));
    return;
  }
  const { result } = shown;
  if (component.type === "kpi") {
    acc.shapes.push(kpiCardXml(shapeId, el, component, { result, results }, pal));
    return;
  }
  const plot = plotOf(
    component,
    { result, results, dataset: datasets[component.dataset], slotMap },
    pal,
  );
  if (plot === null) {
    acc.shapes.push(buildTableFrameXml(shapeId, el, component, result, pal));
    return;
  }
  chartCounter.count += 1;
  const name = `chart${String(chartCounter.count)}.xml`;
  const rid = `rId${String(acc.relId)}`;
  acc.relId += 1;
  acc.rels.push(`<Relationship Id="${rid}" Type="${NS_OD}/chart" Target="../charts/${name}"/>`);
  acc.extraEntries.push(textZipEntry(`ppt/charts/${name}`, buildChartPartXml(plot, pal)));
  acc.chartPaths.push(`/ppt/charts/${name}`);
  acc.shapes.push(buildChartFrameXml(shapeId, el, rid));
}

function appendElement(
  el: Slide["elements"][number],
  shapeId: number,
  ctx: SlideBuildState,
  acc: SlideAcc,
): void {
  if (el.kind === "text") {
    acc.shapes.push(textShapeXml(shapeId, el, ctx.reads.results, ctx.pal));
    return;
  }
  if (el.kind === "shape") {
    acc.shapes.push(shapeXml(shapeId, el, ctx.pal));
    return;
  }
  if (el.kind === "component") {
    appendComponent(el, shapeId, ctx, acc);
    return;
  }
  const img = buildEmbeddedImage(
    shapeId,
    el,
    ctx.reads.images ?? {},
    ctx.pal,
    acc.relId,
    ctx.mediaCounter,
  );
  if (img !== undefined) {
    acc.shapes.push(img.shapeXml);
    acc.rels.push(...img.rels);
    acc.extraEntries.push(...img.entries);
    acc.mediaExts.push(...img.exts);
    acc.relId = img.nextRelId;
  }
}

/** What every slide has around its own elements: the logo, the footer and the slide's number. */
function appendFrame(shapeId: number, ctx: SlideBuildState, acc: SlideAcc): void {
  const logo = ctx.deck.theme?.logo;
  if (logo === undefined) {
    acc.shapes.push(...footerShapesXml(shapeId, ctx, { left: 0, right: 0 }));
    return;
  }
  const mark = logoElement(logo, ctx.reads.images ?? {});
  appendElement(mark, shapeId, ctx, acc);
  const beside = (corner: SlideLogo["corner"]): number =>
    logo.corner === corner ? mark.at.w + 24 : 0;
  const taken = { left: beside("bottom_left"), right: beside("bottom_right") };
  acc.shapes.push(...footerShapesXml(shapeId + 1, ctx, taken));
}

function buildNotesXml(notes: string | undefined, pal: PptxPalette): string | undefined {
  if (notes === undefined || notes.trim() === "") {
    return undefined;
  }
  const body = paragraphsXml(notes, {
    size: 1200,
    bold: false,
    italic: false,
    colorHex: "1F2430",
    font: pal.bodyFont,
    align: "l",
  });
  return `${XML_DECL}<p:notes xmlns:a="${NS_A}" xmlns:r="${NS_OD}" xmlns:p="${NS_P}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>${GRP_SP_PR}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${body}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;
}

function buildOneSlide(ctx: SlideBuildState): BuiltSlide {
  const sorted = [...ctx.slide.elements].sort((a, b) => (a.at.z ?? 1) - (b.at.z ?? 1));
  const acc: SlideAcc = {
    shapes: [],
    rels: [
      `<Relationship Id="rId1" Type="${NS_OD}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`,
    ],
    extraEntries: [],
    chartPaths: [],
    mediaExts: [],
    relId: 2,
  };
  let shapeId = 2;
  for (const el of sorted) {
    appendElement(el, shapeId, ctx, acc);
    shapeId += 1;
  }
  appendFrame(shapeId, ctx, acc);

  const notesXml = buildNotesXml(ctx.slide.notes, ctx.pal);
  if (notesXml !== undefined) {
    acc.rels.push(
      `<Relationship Id="rId${String(acc.relId)}" Type="${NS_OD}/notesSlide" Target="../notesSlides/notesSlide${String(ctx.slideNum)}.xml"/>`,
    );
  }
  const bgHex = hexOf(ctx.slide.background, ctx.pal.bg);
  const slideXml = `${XML_DECL}<p:sld xmlns:a="${NS_A}" xmlns:r="${NS_OD}" xmlns:p="${NS_P}"><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bgHex}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>${GRP_SP_PR}${acc.shapes.join("")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
  const relsXml = `${XML_DECL}<Relationships xmlns="${NS_REL}">${acc.rels.join("")}</Relationships>`;
  return {
    slideXml,
    relsXml,
    notesXml,
    extraEntries: acc.extraEntries,
    chartPaths: acc.chartPaths,
    mediaExts: acc.mediaExts,
  };
}

/** What a deck's file is made from besides the deck: what the person making it may see. */
export interface DeckReads {
  /** Each dataset they could read. */
  readonly results: SlideResults;
  /** Why each of the others couldn't be, in words for a reader of the file. */
  readonly problems?: Readonly<Record<string, string>> | undefined;
  readonly datasets?: App["datasets"];
  readonly images?: Readonly<Record<string, SlideImage>> | undefined;
  /** The workspace's chart colors, and the values it gives fixed ones. */
  readonly palette?: Palette | undefined;
  readonly slotMap?: SlotMap | undefined;
}

/** Generates a native widescreen (16:9) PowerPoint (.pptx) archive from a Dipper slide deck. */
export function buildSlidesPptx(deck: Slides, reads: DeckReads): Uint8Array {
  const pal = paletteOf(deck.theme, reads.palette);
  const visible = deck.slides.filter((slide) => slide.hidden !== true);
  const slides = visible.length > 0 ? visible : deck.slides;
  const entries: ZipEntry[] = [];
  const notesIndices: number[] = [];
  const chartPaths: string[] = [];
  const mediaExts = new Set<string>();
  const chartCounter = { count: 0 };
  const mediaCounter = { count: 0 };

  slides.forEach((slide, index) => {
    const num = index + 1;
    const built = buildOneSlide({
      deck,
      slide,
      slideNum: num,
      totalSlides: slides.length,
      reads,
      pal,
      chartCounter,
      mediaCounter,
    });
    entries.push(
      textZipEntry(`ppt/slides/slide${String(num)}.xml`, built.slideXml),
      textZipEntry(`ppt/slides/_rels/slide${String(num)}.xml.rels`, built.relsXml),
      ...built.extraEntries,
    );
    chartPaths.push(...built.chartPaths);
    for (const ext of built.mediaExts) {
      mediaExts.add(ext);
    }
    if (built.notesXml !== undefined) {
      notesIndices.push(num);
      entries.push(
        textZipEntry(`ppt/notesSlides/notesSlide${String(num)}.xml`, built.notesXml),
        textZipEntry(
          `ppt/notesSlides/_rels/notesSlide${String(num)}.xml.rels`,
          `${XML_DECL}<Relationships xmlns="${NS_REL}"><Relationship Id="rId1" Type="${NS_OD}/slide" Target="../slides/slide${String(num)}.xml"/><Relationship Id="rId2" Type="${NS_OD}/notesMaster" Target="../notesMasters/notesMaster1.xml"/></Relationships>`,
        ),
      );
    }
  });

  const scaffold = buildScaffoldEntries({
    title: deck.slides[0]?.title ?? "Dipper Slides",
    slideCount: slides.length,
    notesIndices,
    chartPaths,
    mediaExts,
    pal,
  });
  return buildZip([...scaffold, ...entries]);
}
