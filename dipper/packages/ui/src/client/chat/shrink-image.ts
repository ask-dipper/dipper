// Makes a pasted image small enough to send (concept/chat.md#images): at most 2000 pixels on its
// longer side, and a JPEG when it is still large as a PNG. A small image goes as it is.
import { Value } from "typebox/value";
import { Attachment, MAX_IMAGE_BYTES } from "@dipper/agent/browser";
import { CHART_BACKGROUNDS } from "@dipper/core/browser";

/** The longer side of an image the AI model is sent, in pixels. */
const MAX_SIDE = 2000;

/** A PNG larger than this is sent as a JPEG. */
const PNG_BYTES = 1_000_000;

/** The image type the chat takes that a file is, or undefined when it is none of them. */
export function imageType(type: string): Attachment["mimeType"] | undefined {
  return Value.Check(Attachment.properties.mimeType, type) ? type : undefined;
}

/** A file's bytes as base64, as a message carries them. */
export async function base64Of(blob: Blob): Promise<string> {
  const reader = new FileReader();
  const read = new Promise<string>((resolve, reject) => {
    reader.onload = () => {
      const url = typeof reader.result === "string" ? reader.result : "";
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () => {
      reject(new Error("The file couldn't be read."));
    };
  });
  reader.readAsDataURL(blob);
  return read;
}

async function drawn(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob === null) {
          reject(new Error("The image couldn't be drawn."));
        } else {
          resolve(blob);
        }
      },
      type,
      quality,
    );
  });
}

/** The image drawn at the size to send: a PNG, or a JPEG when the PNG is large. */
async function redrawn(bitmap: ImageBitmap, scale: number): Promise<Attachment> {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  context?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const png = await drawn(canvas, "image/png");
  if (png.size <= PNG_BYTES) {
    return { mimeType: "image/png", base64: await base64Of(png) };
  }
  if (context !== null) {
    // A JPEG has no transparency, and the browser would make it black. Put it on light mode's card.
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = CHART_BACKGROUNDS.light;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  for (const quality of [0.85, 0.6]) {
    const jpeg = await drawn(canvas, "image/jpeg", quality);
    if (jpeg.size <= MAX_IMAGE_BYTES) {
      return { mimeType: "image/jpeg", base64: await base64Of(jpeg) };
    }
  }
  throw new Error("The image is too large.");
}

/** The image as the chat sends it. A GIF goes as a still of its first frame. */
export async function shrinkImage(file: Blob): Promise<Attachment> {
  const mimeType = imageType(file.type);
  if (mimeType === undefined) {
    throw new Error("Not an image the chat takes.");
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size <= PNG_BYTES && mimeType !== "image/gif") {
      return { mimeType, base64: await base64Of(file) };
    }
    return await redrawn(bitmap, scale);
  } finally {
    bitmap.close();
  }
}
