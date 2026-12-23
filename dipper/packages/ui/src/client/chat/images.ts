// Images in the chat (concept/chat.md#images): whether the AI model reads them, which the ask box
// asks before it takes one, and where the page draws a message's images from.
import { useEffect, useState } from "react";
import type { Attachment } from "@dipper/agent/browser";

/** An image the person just attached or sent, as an address the page draws without the server. */
export const dataUrl = ({ mimeType, base64 }: Attachment): string =>
  `data:${mimeType};base64,${base64}`;

/** The address of a stored message's image, which the server sends its owner alone. */
export const imagePath = (conversation: string, ref: string): string =>
  `/api/chat/conversations/${encodeURIComponent(conversation)}/images/${encodeURIComponent(ref)}`;

declare global {
  interface Window {
    dipperSupportImage?: (path: string) => Promise<Blob>;
  }
}

/** A Pi tab holds its own images in memory. Never request those from the workspace. */
export function useChatImage(path: string): string | undefined {
  const read = path.startsWith("/api/chat/") ? window.dipperSupportImage : undefined;
  const [local, show] = useState<{ path: string; url: string }>();
  useEffect(() => {
    if (read === undefined) {
      return;
    }
    let disposed = false;
    let url: string | undefined;
    void read(path)
      .then((image) => {
        if (!disposed && /^image\/(png|jpeg|gif|webp)$/.test(image.type)) {
          url = URL.createObjectURL(image);
          show({ path, url });
        }
      })
      .catch(() => {
        if (!disposed) {
          show(undefined);
        }
      });
    return () => {
      disposed = true;
      if (url !== undefined) {
        URL.revokeObjectURL(url);
      }
    };
  }, [path, read]);
  if (read === undefined) {
    return path;
  }
  return local?.path === path ? local.url : undefined;
}
