// A picture's own width and height, read from its file, so a slide can place it without
// stretching it.

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** Undefined unless there is something to see both ways. */
const sizeOf = (width: number, height: number): Size | undefined =>
  width > 0 && height > 0 ? { width, height } : undefined;

/** A PNG says its size in its first chunk. */
const pngSize = (view: DataView): Size | undefined =>
  view.byteLength < 24 ? undefined : sizeOf(view.getUint32(16), view.getUint32(20));

/** Whether a JPEG segment starts a frame: these, but for the tables in between, hold its size. */
const startsFrame = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);

/** A JPEG says its size where its frame starts, past segments that each say their length. */
function jpegSize(view: DataView): Size | undefined {
  let at = 2;
  while (at + 9 <= view.byteLength && view.getUint8(at) === 0xff) {
    if (startsFrame(view.getUint8(at + 1))) {
      return sizeOf(view.getUint16(at + 7), view.getUint16(at + 5));
    }
    at += 2 + view.getUint16(at + 2);
  }
  return undefined;
}

/** An SVG says its size as its view box, or else as its width and height. */
function svgSize(svg: string): Size | undefined {
  const root = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? "";
  const set = (name: string): string =>
    new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(root)?.[1]?.trim() ?? "";
  const box = set("viewBox").split(/[\s,]+/);
  const [width, height] = box.length === 4 ? box.slice(2) : [set("width"), set("height")];
  const pixels = (length = ""): number =>
    /^[\d.]+(?:px)?$/i.test(length) ? Number.parseFloat(length) : 0;
  return sizeOf(pixels(width), pixels(height));
}

/** The picture's size, or undefined when its file doesn't say one. */
export function imageSize(ext: "png" | "jpg" | "svg", bytes: Uint8Array): Size | undefined {
  if (ext === "svg") {
    return svgSize(new TextDecoder().decode(bytes));
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return ext === "png" ? pngSize(view) : jpegSize(view);
}
