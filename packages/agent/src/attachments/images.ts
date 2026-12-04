// Images a person pastes into a message (concept/chat.md#images). They are checked before
// anything is stored, sent to the AI model after the text, and read back by a reference that names
// the transcript entry, so the history never carries their bytes. Screenshots the agent takes are
// read back the same way.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ImageContent, Message, TextContent } from "@earendil-works/pi-ai";
import type { Conversation, EntryId, EntryRecord } from "@earendil-works/pi-durable";
import { MAX_IMAGE_BYTES, MAX_IMAGES, type Attachment, type ImageRef } from "../browser.ts";

const context = BACKGROUND_CONTEXT;

/** The conversation's AI model can't read images. */
export class ImagesNotSupported extends Error {
  constructor() {
    super("This AI model can't read images.");
    this.name = "ImagesNotSupported";
  }
}

/** An image that isn't what it claims, is too large, or is one too many. */
export class ImageRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageRefused";
  }
}

/** A stored image, as its owner's browser is sent it. */
export interface StoredImage {
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

/** Base64 as the page sends a file's bytes. */
export const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** The first bytes of each image type. WebP also names itself after its length. */
const STARTS: Readonly<Record<Attachment["mimeType"], readonly number[]>> = {
  "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  "image/jpeg": [0xff, 0xd8, 0xff],
  "image/gif": [0x47, 0x49, 0x46, 0x38],
  "image/webp": [0x52, 0x49, 0x46, 0x46],
};

function startsWith(bytes: Uint8Array, start: readonly number[], at = 0): boolean {
  return start.every((byte, index) => bytes[at + index] === byte);
}

/** Whether the bytes are an image of the type they claim to be. */
function isType(bytes: Uint8Array, mimeType: Attachment["mimeType"]): boolean {
  if (!startsWith(bytes, STARTS[mimeType])) {
    return false;
  }
  return mimeType !== "image/webp" || startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8);
}

function checkImage({ mimeType, base64 }: Attachment): void {
  if (!BASE64.test(base64)) {
    throw new ImageRefused("An image wasn't sent as base64.");
  }
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length > MAX_IMAGE_BYTES) {
    throw new ImageRefused("An image is too large.");
  }
  if (!isType(bytes, mimeType)) {
    throw new ImageRefused(`An image isn't the ${mimeType} it claims to be.`);
  }
}

/** Refuses a message's images when the AI model can't read them or one of them is wrong. */
export function checkImages(images: readonly Attachment[], seesImages: boolean): void {
  if (images.length === 0) {
    return;
  }
  if (!seesImages) {
    throw new ImagesNotSupported();
  }
  if (images.length > MAX_IMAGES) {
    throw new ImageRefused(`A message holds up to ${String(MAX_IMAGES)} images.`);
  }
  images.forEach(checkImage);
}

/**
 * What the AI model is sent for a message: its text, then what Dipper attaches to it, such as a
 * bar's selection and its CSV files' notes, then its images.
 */
export function contentOf(
  prompt: string,
  images: readonly Attachment[],
  attachments: readonly TextContent[] = [],
): string | (TextContent | ImageContent)[] {
  if (images.length === 0 && attachments.length === 0) {
    return prompt;
  }
  const text: TextContent[] = prompt === "" ? [] : [{ type: "text", text: prompt }];
  return [
    ...text,
    ...attachments,
    ...images.map(({ mimeType, base64 }): ImageContent => ({
      type: "image",
      data: base64,
      mimeType,
    })),
  ];
}

/** The images of a person's message. */
function imagesOf(content: Message["content"]): ImageContent[] {
  if (typeof content === "string") {
    return [];
  }
  return content.flatMap((block) => (block.type === "image" ? [block] : []));
}

/**
 * The images of a message: a person's pasted images, or a screenshot the agent took
 * (concept/chat.md#screenshots). Other messages hold none.
 */
function messageImages(message: Message): ImageContent[] {
  return message.role === "user" || message.role === "toolResult" ? imagesOf(message.content) : [];
}

/** The images of every message in one transcript entry, in order. */
function entryImages(entry: EntryRecord): ImageContent[] {
  return (entry.model ?? []).flatMap(messageImages);
}

/**
 * References to a message's images: the entry's ID and each image's place among the entry's
 * images, counted on from `before`, the images of the entry's earlier messages.
 */
export function imageRefs(entryId: string, message: Message, before: number): ImageRef[] {
  return messageImages(message).map(({ mimeType }, index) => ({
    ref: `${entryId}.${String(before + index)}`,
    mimeType,
  }));
}

/** An entry ID read back from a reference: Pi Durable's IDs are positive whole numbers. */
const isEntryId = (value: number): value is EntryId => Number.isSafeInteger(value) && value > 0;

/**
 * The image a reference from the conversation's history names, or undefined when none does. It
 * reads that one entry, however long the conversation is.
 */
export async function imageOf(
  conversation: Pick<Conversation, "entries">,
  ref: string,
): Promise<StoredImage | undefined> {
  const parts = /^(\d+)\.(\d+)$/.exec(ref);
  const id = Number(parts?.[1]);
  if (parts === null || !isEntryId(id)) {
    return undefined;
  }
  const page = await conversation.entries(
    { minEntryId: id, maxEntryId: id },
    1,
    undefined,
    context,
  );
  const entry = page.items.find((each) => each.id === id);
  const image = entry === undefined ? undefined : entryImages(entry)[Number(parts[2])];
  return image === undefined
    ? undefined
    : { mimeType: image.mimeType, bytes: Buffer.from(image.data, "base64") };
}
