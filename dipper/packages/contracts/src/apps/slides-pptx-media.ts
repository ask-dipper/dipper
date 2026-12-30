// Image and SVG logo embedding for native PowerPoint (.pptx) export.
import type { BrandAsset, ImageElement } from "./slides.ts";
import { EMU_PER_PX, NS_OD, xmlEscape, type PptxPalette } from "./slides-pptx-scaffold.ts";
import type { ZipEntry } from "./slides-zip.ts";

// Valid 1x1 transparent PNG used as the raster fallback alongside Office 2019+ svgBlip.
const TRANSPARENT_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function decodeBase64(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, "");
  if (typeof atob === "function") {
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(Buffer.from(clean, "base64"));
}

interface DecodedImage {
  readonly ext: "png" | "jpg" | "svg";
  readonly bytes: Uint8Array;
}

function decodeDataUrl(dataUrl: string, inkHex: string): DecodedImage | undefined {
  const match = /^data:image\/(png|jpeg|jpg|svg\+xml)(;base64|;utf8)?,(.*)$/is.exec(dataUrl);
  if (match === null) {
    return undefined;
  }
  const mime = (match[1] ?? "").toLowerCase();
  const encoding = (match[2] ?? "").toLowerCase();
  const payload = match[3] ?? "";
  if (mime === "svg+xml") {
    const rawSvg =
      encoding === ";base64"
        ? new TextDecoder().decode(decodeBase64(payload))
        : decodeURIComponent(payload);
    const themed = rawSvg.replaceAll("currentColor", `#${inkHex}`);
    return { ext: "svg", bytes: new TextEncoder().encode(themed) };
  }
  if (encoding !== ";base64") {
    return undefined;
  }
  return {
    ext: mime === "png" ? "png" : "jpg",
    bytes: decodeBase64(payload),
  };
}

export interface EmbeddedImageResult {
  readonly shapeXml: string;
  readonly rels: readonly string[];
  readonly entries: readonly ZipEntry[];
  readonly exts: readonly string[];
  readonly nextRelId: number;
}

function pictureXml(shapeId: number, el: ImageElement, rasterRid: string, svgRid?: string): string {
  const x = Math.round(el.at.x * EMU_PER_PX);
  const y = Math.round(el.at.y * EMU_PER_PX);
  const cx = Math.round(el.at.w * EMU_PER_PX);
  const cy = Math.round(el.at.h * EMU_PER_PX);
  const extLst =
    svgRid === undefined
      ? ""
      : `<a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${svgRid}"/></a:ext></a:extLst>`;
  return [
    `<p:pic><p:nvPicPr><p:cNvPr id="${String(shapeId)}" name="${xmlEscape(el.id)}" descr="${xmlEscape(el.alt)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>`,
    `<p:blipFill><a:blip r:embed="${rasterRid}">${extLst}</a:blip><a:stretch><a:fillRect/></a:stretch></p:blipFill>`,
    `<p:spPr><a:xfrm><a:off x="${String(x)}" y="${String(y)}"/><a:ext cx="${String(cx)}" cy="${String(cy)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`,
  ].join("");
}

/** Embeds a raster or SVG image element into a PowerPoint slide. */
export function buildEmbeddedImage(
  shapeId: number,
  el: ImageElement,
  assets: Readonly<Record<string, BrandAsset>>,
  pal: PptxPalette,
  relId: number,
  mediaCounter: { count: number },
): EmbeddedImageResult | undefined {
  const source = el.asset !== undefined ? assets[el.asset]?.dataUrl : el.src;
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
      shapeXml: pictureXml(shapeId, el, pngRid, svgRid),
      rels: [
        `<Relationship Id="${pngRid}" Type="${NS_OD}/image" Target="../media/${pngName}"/>`,
        `<Relationship Id="${svgRid}" Type="${NS_OD}/image" Target="../media/${svgName}"/>`,
      ],
      entries: [
        { path: `ppt/media/${pngName}`, data: decodeBase64(TRANSPARENT_PNG_B64) },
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
    shapeXml: pictureXml(shapeId, el, rid),
    rels: [`<Relationship Id="${rid}" Type="${NS_OD}/image" Target="../media/${fileName}"/>`],
    entries: [{ path: `ppt/media/${fileName}`, data: decoded.bytes }],
    exts: [decoded.ext],
    nextRelId: relId + 1,
  };
}
