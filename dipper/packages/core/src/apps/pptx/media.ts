// Image and SVG logo embedding for native PowerPoint (.pptx) export.
import {
  LOGO_MARGIN,
  logoSize,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  type ImageElement,
  type SlideImage,
  type SlideLogo,
} from "@dipper/contracts";
import { imageSize, type Size } from "./image-size.ts";
import { NS_OD, xfrmXml, xmlEscape, type PptxPalette } from "./scaffold.ts";
import type { ZipEntry } from "./zip.ts";

/** One clear pixel, for a program that can't draw the SVG beside it. */
const CLEAR_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNgAAIAAAUAAen63NgAAAAASUVORK5CYII=";

/**
 * An SVG written out in its address, decoded. One may hold a percent sign of its own, such as
 * width="100%", and letters outside ASCII as they are, so only what is encoded changes.
 */
const decodeSvg = (text: string): string =>
  text.replaceAll(/(?:%[\da-f]{2})+/gi, (bytes) =>
    Buffer.from(bytes.replaceAll("%", ""), "hex").toString("utf8"),
  );

interface DecodedImage {
  readonly ext: "png" | "jpg" | "svg";
  readonly bytes: Uint8Array;
}

function decodeDataUrl(dataUrl: string, inkHex: string): DecodedImage | undefined {
  const match = /^data:image\/(png|jpe?g|svg\+xml)((?:;[^;,]*)*),(.*)$/is.exec(dataUrl);
  if (match === null) {
    return undefined;
  }
  const [, mime = "", settings = "", payload = ""] = match;
  const base64 = settings.toLowerCase().endsWith(";base64");
  if (mime.toLowerCase() === "svg+xml") {
    const svg = base64 ? Buffer.from(payload, "base64").toString("utf8") : decodeSvg(payload);
    const themed = svg.replaceAll("currentColor", `#${inkHex}`);
    return { ext: "svg", bytes: new TextEncoder().encode(themed) };
  }
  return base64
    ? {
        ext: mime.toLowerCase() === "png" ? "png" : "jpg",
        bytes: new Uint8Array(Buffer.from(payload, "base64")),
      }
    : undefined;
}

export interface EmbeddedImageResult {
  readonly shapeXml: string;
  readonly rels: readonly string[];
  readonly entries: readonly ZipEntry[];
  readonly exts: readonly string[];
  readonly nextRelId: number;
}

/**
 * Where a picture goes in its box, and what is cropped from it, so it keeps its shape: whole in the
 * box's middle, or filling the box. One of no known size is stretched over the box.
 */
function placed(
  { at, fit = "contain" }: Pick<ImageElement, "at" | "fit">,
  size: Size | undefined,
): { readonly at: Omit<ImageElement["at"], "z">; readonly crop: string } {
  if (size === undefined) {
    return { at, crop: "" };
  }
  const [across, down] = [at.w / size.width, at.h / size.height];
  const scale = fit === "cover" ? Math.max(across, down) : Math.min(across, down);
  const [w, h] = [size.width * scale, size.height * scale];
  if (fit === "contain") {
    return { at: { x: at.x + (at.w - w) / 2, y: at.y + (at.h - h) / 2, w, h }, crop: "" };
  }
  // Each side loses half of what doesn't fit, in thousandths of a percent of the whole picture.
  const cut = (whole: number, shown: number): string =>
    String(Math.round(((whole - shown) / 2 / whole) * 100_000));
  const [x, y] = [cut(w, at.w), cut(h, at.h)];
  return { at, crop: `<a:srcRect l="${x}" t="${y}" r="${x}" b="${y}"/>` };
}

function pictureXml(
  shapeId: number,
  el: ImageElement,
  { ext, bytes }: DecodedImage,
  rasterRid: string,
  svgRid?: string,
): string {
  const { at, crop } = placed(el, imageSize(ext, bytes));
  const extLst =
    svgRid === undefined
      ? ""
      : `<a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${svgRid}"/></a:ext></a:extLst>`;
  return [
    `<p:pic><p:nvPicPr><p:cNvPr id="${String(shapeId)}" name="${xmlEscape(el.id)}" descr="${xmlEscape(el.alt)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>`,
    `<p:blipFill><a:blip r:embed="${rasterRid}">${extLst}</a:blip>${crop}<a:stretch><a:fillRect/></a:stretch></p:blipFill>`,
    `<p:spPr>${xfrmXml("a", at)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`,
  ].join("");
}

/** The logo as a picture in its corner, as wide as it is drawn on the page. */
export function logoElement(
  { asset, corner, size }: SlideLogo,
  images: Readonly<Record<string, SlideImage>>,
): ImageElement {
  const { h, w: widest } = logoSize(size);
  const decoded = decodeDataUrl(images[asset]?.dataUrl ?? "", "");
  const shape = decoded === undefined ? undefined : imageSize(decoded.ext, decoded.bytes);
  const w = shape === undefined ? widest : Math.min(widest, (h * shape.width) / shape.height);
  const at = {
    x: corner.endsWith("left") ? LOGO_MARGIN.x : SLIDE_WIDTH - LOGO_MARGIN.x - w,
    y: corner.startsWith("top") ? LOGO_MARGIN.y : SLIDE_HEIGHT - LOGO_MARGIN.y - h,
  };
  return { id: "deck_logo", kind: "image", asset, alt: "Logo", at: { ...at, w, h } };
}

/** Embeds a raster or SVG image element into a PowerPoint slide. */
export function buildEmbeddedImage(
  shapeId: number,
  el: ImageElement,
  images: Readonly<Record<string, SlideImage>>,
  pal: PptxPalette,
  relId: number,
  mediaCounter: { count: number },
): EmbeddedImageResult | undefined {
  const source = el.asset !== undefined ? images[el.asset]?.dataUrl : el.src;
  if (source === undefined) {
    return undefined;
  }
  const decoded = decodeDataUrl(source, pal.ink);
  if (decoded === undefined) {
    return undefined;
  }
  if (decoded.ext === "svg") {
    mediaCounter.count += 1;
    const pngName = `image${String(mediaCounter.count)}.png`;
    mediaCounter.count += 1;
    const svgName = `image${String(mediaCounter.count)}.svg`;
    const pngRid = `rId${String(relId)}`;
    const svgRid = `rId${String(relId + 1)}`;
    return {
      shapeXml: pictureXml(shapeId, el, decoded, pngRid, svgRid),
      rels: [
        `<Relationship Id="${pngRid}" Type="${NS_OD}/image" Target="../media/${pngName}"/>`,
        `<Relationship Id="${svgRid}" Type="${NS_OD}/image" Target="../media/${svgName}"/>`,
      ],
      entries: [
        { path: `ppt/media/${pngName}`, data: new Uint8Array(Buffer.from(CLEAR_PNG, "base64")) },
        { path: `ppt/media/${svgName}`, data: decoded.bytes },
      ],
      exts: ["png", "svg"],
      nextRelId: relId + 2,
    };
  }
  mediaCounter.count += 1;
  const fileName = `image${String(mediaCounter.count)}.${decoded.ext}`;
  const rid = `rId${String(relId)}`;
  return {
    shapeXml: pictureXml(shapeId, el, decoded, rid),
    rels: [`<Relationship Id="${rid}" Type="${NS_OD}/image" Target="../media/${fileName}"/>`],
    entries: [{ path: `ppt/media/${fileName}`, data: decoded.bytes }],
    exts: [decoded.ext],
    nextRelId: relId + 1,
  };
}
