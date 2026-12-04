// Text to the clipboard, for the copy buttons: an answer's, a conversation's, a model's SQL, and a
// cell's full value on the Data page.

/** Copies the text, or fails where the page has no clipboard. */
export async function copy(text: string): Promise<void> {
  // navigator.clipboard is missing outside a secure context, such as plain http on another host.
  if (typeof navigator.clipboard === "undefined") {
    throw new Error("No clipboard here.");
  }
  await navigator.clipboard.writeText(text);
}
