// OOXML package scaffold, Office theme, masters, layouts, and docProps for PowerPoint (.pptx) export.
import {
  primaryFontFamily,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  type SlideBox,
  type SlideTheme,
} from "@dipper/contracts";
import { DEFAULT_PALETTE, OTHER, type Palette } from "../../theme/palette.ts";
import { textZipEntry, type ZipEntry } from "./zip.ts";

export const NS_REL = "http://schemas.openxmlformats.org/package/2006/relationships";
export const NS_OD = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const NS_P = "http://schemas.openxmlformats.org/presentationml/2006/main";
export const NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_CT = "http://schemas.openxmlformats.org/package/2006/content-types";
export const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
export const GRP_SP_PR =
  '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
export const EMU_PER_PX = 7620;

/** A place on the slide, in the units PowerPoint measures in. */
export function xfrmXml(tag: "a" | "p", { x, y, w, h }: Omit<SlideBox, "z">): string {
  const emu = (px: number): string => String(Math.round(px * EMU_PER_PX));
  return `<${tag}:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></${tag}:xfrm>`;
}

export interface PptxPalette {
  readonly bg: string;
  readonly surface: string;
  readonly ink: string;
  readonly muted: string;
  readonly accent: string;
  readonly border: string;
  readonly grid: string;
  readonly highlight: string;
  readonly isDark: boolean;
  readonly good: string;
  readonly bad: string;
  /** The workspace's 8 chart colors, and the gray past them, as six hex digits. */
  readonly series: readonly string[];
  readonly other: string;
  readonly titleFont: string;
  readonly bodyFont: string;
  /** For tables and axes: the deck's number font, or its body font. */
  readonly numberFont: string;
  /** For a KPI's value: the deck's number font, or its title font. */
  readonly valueFont: string;
}

/** Every character but those XML can hold, such as the vertical tab text pasted from Word has. */
const NOT_XML = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;

/** Text as XML holds it. PowerPoint opens no file with a character that isn't XML's. */
export function xmlEscape(text: string): string {
  return text
    .replaceAll(NOT_XML, " ")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function hexOf(color: string | undefined, fallback: string): string {
  if (color !== undefined && /^#[0-9a-fA-F]{6}$/.test(color)) {
    return color.slice(1).toUpperCase();
  }
  return fallback;
}

function parseRgb(hex: string): readonly [number, number, number] {
  const n = Number.parseInt(hex, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function blendHex(baseHex: string, mixHex: string, weight: number): string {
  const [r1, g1, b1] = parseRgb(baseHex);
  const [r2, g2, b2] = parseRgb(mixHex);
  const c = (a: number, b: number): string =>
    Math.round(a * (1 - weight) + b * weight)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return `${c(r1, r2)}${c(g1, g2)}${c(b1, b2)}`;
}

function isDarkHex(hex: string): boolean {
  const [r, g, b] = parseRgb(hex);
  return (r * 299 + g * 587 + b * 114) / 1000 < 128;
}

const LIGHT_DEFAULTS = { surface: "F3F6FA", ink: "1F2430", muted: "545B69", accent: "D9574F" };
const FONT = "Helvetica Neue";
const DARK_DEFAULTS = { surface: "1E293B", ink: "F8FAFC", muted: "CBD5E1", accent: "38BDF8" };

const TONES = {
  light: { good: "0C736A", bad: "C62F2B" },
  dark: { good: "34D399", bad: "F87171" },
} as const;

function fontsOf({ titleFont = FONT, bodyFont = FONT, numberFont }: SlideTheme) {
  return {
    titleFont: primaryFontFamily(titleFont),
    bodyFont: primaryFontFamily(bodyFont),
    numberFont: primaryFontFamily(numberFont ?? bodyFont),
    valueFont: primaryFontFamily(numberFont ?? titleFont),
  };
}

export function paletteOf(theme: SlideTheme = {}, charts: Palette = DEFAULT_PALETTE): PptxPalette {
  const bg = hexOf(theme.background, "FFFFFF");
  const isDark = isDarkHex(bg);
  const mode = isDark ? "dark" : "light";
  const defs = isDark ? DARK_DEFAULTS : LIGHT_DEFAULTS;
  const surface = hexOf(theme.surface, defs.surface);
  const ink = hexOf(theme.ink, defs.ink);
  const muted = hexOf(theme.muted, defs.muted);
  const accent = hexOf(theme.accent, defs.accent);
  return {
    bg,
    surface,
    ink,
    muted,
    accent,
    border: blendHex(surface, muted, isDark ? 0.35 : 0.25),
    grid: blendHex(bg, muted, isDark ? 0.28 : 0.18),
    highlight: blendHex(bg, accent, isDark ? 0.22 : 0.12),
    isDark,
    series: charts[mode].map((color, index) => hexOf(theme.series?.[index] ?? color, color)),
    good: hexOf(theme.good, TONES[mode].good),
    bad: hexOf(theme.bad, TONES[mode].bad),
    other: OTHER[mode].slice(1).toUpperCase(),
    ...fontsOf(theme),
  };
}

function buildThemeXml(pal: PptxPalette): string {
  const dk1 = pal.isDark ? "0F172A" : pal.ink;
  const lt1 = pal.isDark ? pal.ink : pal.bg;
  return [
    `${XML_DECL}<a:theme xmlns:a="${NS_A}" name="Dipper Theme"><a:themeElements>`,
    `<a:clrScheme name="Dipper"><a:dk1><a:srgbClr val="${dk1}"/></a:dk1><a:lt1><a:srgbClr val="${lt1}"/></a:lt1>`,
    `<a:dk2><a:srgbClr val="${pal.muted}"/></a:dk2><a:lt2><a:srgbClr val="${pal.surface}"/></a:lt2>`,
    ...pal.series
      .slice(0, 6)
      .map(
        (hex, at) =>
          `<a:accent${String(at + 1)}><a:srgbClr val="${hex}"/></a:accent${String(at + 1)}>`,
      ),
    `<a:hlink><a:srgbClr val="2563EB"/></a:hlink><a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink></a:clrScheme>`,
    `<a:fontScheme name="Dipper"><a:majorFont><a:latin typeface="${xmlEscape(pal.titleFont)}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>`,
    `<a:minorFont><a:latin typeface="${xmlEscape(pal.bodyFont)}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>`,
    `<a:fmtScheme name="Dipper"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>`,
    `<a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="28575"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>`,
    `<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>`,
    `<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>`,
    `</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`,
  ].join("");
}

function contentTypesXml(
  slideCount: number,
  notesIndices: readonly number[],
  chartPaths: readonly string[],
  mediaExts: ReadonlySet<string>,
): string {
  const mimeByExt: Readonly<Record<string, string>> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    svg: "image/svg+xml",
  };
  const mediaDefaults = [...mediaExts]
    .filter((ext) => mimeByExt[ext] !== undefined)
    .map(
      (ext) =>
        `<Default Extension="${ext}" ContentType="${mimeByExt[ext] ?? "application/octet-stream"}"/>`,
    )
    .join("");
  const slideOverrides = Array.from(
    { length: slideCount },
    (_, i) =>
      `<Override PartName="/ppt/slides/slide${String(i + 1)}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
  ).join("");
  const noteOverrides = notesIndices
    .map(
      (n) =>
        `<Override PartName="/ppt/notesSlides/notesSlide${String(n)}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`,
    )
    .join("");
  const notesMasterOverride =
    notesIndices.length > 0
      ? `<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/><Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>`
      : "";
  const chartOverrides = chartPaths
    .map(
      (p) =>
        `<Override PartName="${p}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`,
    )
    .join("");
  return [
    `${XML_DECL}<Types xmlns="${NS_CT}">`,
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`,
    `<Default Extension="xml" ContentType="application/xml"/>${mediaDefaults}`,
    `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>`,
    `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>`,
    `<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>`,
    `<Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/>`,
    `<Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/>`,
    `<Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/>`,
    `<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>`,
    `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>`,
    `<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>`,
    `${notesMasterOverride}${slideOverrides}${noteOverrides}${chartOverrides}</Types>`,
  ].join("");
}

function docPropsEntries(title: string, slideCount: number): ZipEntry[] {
  const core = `${XML_DECL}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xmlEscape(title)}</dc:title><dc:creator>Dipper Slides</dc:creator></cp:coreProperties>`;
  const app = `${XML_DECL}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Dipper Slides</Application><PresentationFormat>Widescreen</PresentationFormat><Slides>${String(slideCount)}</Slides><ScaleCrop>false</ScaleCrop><LinksUpToDate>false</LinksUpToDate><SharedDoc>false</SharedDoc><HyperlinksChanged>false</HyperlinksChanged></Properties>`;
  return [textZipEntry("docProps/core.xml", core), textZipEntry("docProps/app.xml", app)];
}

function propsEntries(): ZipEntry[] {
  const presProps = `${XML_DECL}<p:presentationPr xmlns:a="${NS_A}" xmlns:r="${NS_OD}" xmlns:p="${NS_P}"/>`;
  const viewProps = `${XML_DECL}<p:viewPr xmlns:a="${NS_A}" xmlns:r="${NS_OD}" xmlns:p="${NS_P}"><p:normalViewPr><p:restoredLeft sz="15611"/><p:restoredTop sz="94658"/></p:normalViewPr><p:slideViewPr><p:cSldViewPr snapToGrid="0"><p:cViewPr varScale="1"><p:scale><a:sx n="100" d="100"/><a:sy n="100" d="100"/></p:scale><p:origin x="0" y="0"/></p:cViewPr><p:guideLst/></p:cSldViewPr></p:slideViewPr></p:viewPr>`;
  const tableStyles = `${XML_DECL}<a:tblStyleLst xmlns:a="${NS_A}" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`;
  return [
    textZipEntry("ppt/presProps.xml", presProps),
    textZipEntry("ppt/viewProps.xml", viewProps),
    textZipEntry("ppt/tableStyles.xml", tableStyles),
  ];
}

function notesMasterEntries(pal: PptxPalette): ZipEntry[] {
  const sldImgPh = `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="1143000"/><a:ext cx="5486400" cy="3086100"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:sp>`;
  const bodyPh = `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4572000"/><a:ext cx="5486400" cy="3657600"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`;
  const master = `${XML_DECL}<p:notesMaster xmlns:a="${NS_A}" xmlns:r="${NS_OD}" xmlns:p="${NS_P}"><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>${GRP_SP_PR}${sldImgPh}${bodyPh}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:notesStyle><a:lvl1pPr algn="l"><a:defRPr sz="1200"/></a:lvl1pPr></p:notesStyle></p:notesMaster>`;
  const rels = `${XML_DECL}<Relationships xmlns="${NS_REL}"><Relationship Id="rId1" Type="${NS_OD}/theme" Target="../theme/theme2.xml"/></Relationships>`;
  return [
    textZipEntry("ppt/notesMasters/notesMaster1.xml", master),
    textZipEntry("ppt/notesMasters/_rels/notesMaster1.xml.rels", rels),
    textZipEntry("ppt/theme/theme2.xml", buildThemeXml(pal)),
  ];
}

export interface ScaffoldInput {
  readonly title: string;
  readonly slideCount: number;
  readonly notesIndices: readonly number[];
  readonly chartPaths: readonly string[];
  readonly mediaExts: ReadonlySet<string>;
  readonly pal: PptxPalette;
}

/** Builds ECMA-376 compliant package root, theme, slide master/layout, notes master, and docProps entries. */
export function buildScaffoldEntries(input: ScaffoldInput): ZipEntry[] {
  const hasNotes = input.notesIndices.length > 0;
  const rootRels = `${XML_DECL}<Relationships xmlns="${NS_REL}"><Relationship Id="rId1" Type="${NS_OD}/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${NS_OD}/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const presRels: string[] = [
    `<Relationship Id="rId1" Type="${NS_OD}/slideMaster" Target="slideMasters/slideMaster1.xml"/>`,
    `<Relationship Id="rId2" Type="${NS_OD}/presProps" Target="presProps.xml"/>`,
    `<Relationship Id="rId3" Type="${NS_OD}/viewProps" Target="viewProps.xml"/>`,
    `<Relationship Id="rId4" Type="${NS_OD}/theme" Target="theme/theme1.xml"/>`,
    `<Relationship Id="rId5" Type="${NS_OD}/tableStyles" Target="tableStyles.xml"/>`,
  ];
  let nextRid = 6;
  const notesMasterXml = hasNotes
    ? (() => {
        const rid = `rId${String(nextRid)}`;
        nextRid += 1;
        presRels.push(
          `<Relationship Id="${rid}" Type="${NS_OD}/notesMaster" Target="notesMasters/notesMaster1.xml"/>`,
        );
        return `<p:notesMasterIdLst><p:notesMasterId r:id="${rid}"/></p:notesMasterIdLst>`;
      })()
    : "";
  const sldIds = Array.from({ length: input.slideCount }, (_, i) => {
    const rid = `rId${String(nextRid + i)}`;
    presRels.push(
      `<Relationship Id="${rid}" Type="${NS_OD}/slide" Target="slides/slide${String(i + 1)}.xml"/>`,
    );
    return `<p:sldId id="${String(256 + i)}" r:id="${rid}"/>`;
  }).join("");
  const presentation = `${XML_DECL}<p:presentation xmlns:a="${NS_A}" xmlns:r="${NS_OD}" xmlns:p="${NS_P}"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>${notesMasterXml}<p:sldIdLst>${sldIds}</p:sldIdLst><p:sldSz cx="${String(SLIDE_WIDTH * EMU_PER_PX)}" cy="${String(SLIDE_HEIGHT * EMU_PER_PX)}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr><a:lvl1pPr algn="l"><a:defRPr sz="1800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:defaultTextStyle></p:presentation>`;
  const master = `${XML_DECL}<p:sldMaster xmlns:a="${NS_A}" xmlns:r="${NS_OD}" xmlns:p="${NS_P}"><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>${GRP_SP_PR}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:defRPr sz="2400"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr algn="l"><a:defRPr sz="1200"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr algn="l"><a:defRPr sz="1200"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`;
  const masterRels = `${XML_DECL}<Relationships xmlns="${NS_REL}"><Relationship Id="rId1" Type="${NS_OD}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="${NS_OD}/theme" Target="../theme/theme1.xml"/></Relationships>`;
  const layout = `${XML_DECL}<p:sldLayout xmlns:a="${NS_A}" xmlns:r="${NS_OD}" xmlns:p="${NS_P}" type="blank"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>${GRP_SP_PR}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
  const layoutRels = `${XML_DECL}<Relationships xmlns="${NS_REL}"><Relationship Id="rId1" Type="${NS_OD}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`;

  return [
    textZipEntry(
      "[Content_Types].xml",
      contentTypesXml(input.slideCount, input.notesIndices, input.chartPaths, input.mediaExts),
    ),
    textZipEntry("_rels/.rels", rootRels),
    ...docPropsEntries(input.title, input.slideCount),
    textZipEntry("ppt/presentation.xml", presentation),
    textZipEntry(
      "ppt/_rels/presentation.xml.rels",
      `${XML_DECL}<Relationships xmlns="${NS_REL}">${presRels.join("")}</Relationships>`,
    ),
    ...propsEntries(),
    textZipEntry("ppt/slideMasters/slideMaster1.xml", master),
    textZipEntry("ppt/slideMasters/_rels/slideMaster1.xml.rels", masterRels),
    textZipEntry("ppt/slideLayouts/slideLayout1.xml", layout),
    textZipEntry("ppt/slideLayouts/_rels/slideLayout1.xml.rels", layoutRels),
    textZipEntry("ppt/theme/theme1.xml", buildThemeXml(input.pal)),
    ...(hasNotes ? notesMasterEntries(input.pal) : []),
  ];
}
