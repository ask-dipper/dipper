// Images in the chat (concept/chat.md#images): the route a person's page reads a message's image
// from, and the replies to images and CSV files the agent refuses. An image is its owner's alone,
// like the conversation, and its bytes are never logged.
import {
  ConversationNotFound,
  FileRefused,
  ImageRefused,
  ImagesNotSupported,
  type Agent,
} from "@dipper/agent";
import { Attachment } from "@dipper/agent/browser";
import { failure } from "@dipper/core";
import type { Request, Response } from "express";
import { Value } from "typebox/value";

/** The failure for images or CSV files the agent refused, or undefined for any other error. */
export function attachmentRefusal(error: unknown): ReturnType<typeof failure> | undefined {
  return error instanceof ImagesNotSupported ||
    error instanceof ImageRefused ||
    error instanceof FileRefused
    ? failure("invalid_input", error.message)
    : undefined;
}

/**
 * Sends one image of the person's conversation, by its reference in the history. The browser may
 * keep it, since a reference always names the same image, and must take its type as told.
 */
export async function sendImage(
  agent: Agent,
  email: string,
  request: Request,
  response: Response,
): Promise<void> {
  const id = String(request.params["id"]);
  const image = await agent.image(email, id, String(request.params["ref"]));
  // Only the types a message may hold are sent, so a stored type can never make a page of it.
  if (image === undefined || !Value.Check(Attachment.properties.mimeType, image.mimeType)) {
    throw new ConversationNotFound(id);
  }
  response
    .status(200)
    .set({
      "content-type": image.mimeType,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'",
      "cache-control": "private, max-age=31536000, immutable",
    })
    .send(Buffer.from(image.bytes));
}
