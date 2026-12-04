// Images in the chat (concept/chat.md#images): whether the AI model reads them, which the ask box
// asks before it takes one, and where the page draws a message's images from.
import type { Attachment } from "@dipper/agent/browser";

/** An image the person just attached or sent, as an address the page draws without the server. */
export const dataUrl = ({ mimeType, base64 }: Attachment): string =>
  `data:${mimeType};base64,${base64}`;

/** The address of a stored message's image, which the server sends its owner alone. */
export const imagePath = (conversation: string, ref: string): string =>
  `/api/chat/conversations/${encodeURIComponent(conversation)}/images/${encodeURIComponent(ref)}`;
