// For tests: typing in the ask box, which is an editor and not a field with a value.
import { Editor } from "@tiptap/core";
import { act, fireEvent } from "@testing-library/react";

/** Replaces what the ask box holds with the text, as typing it would, the caret after it. */
export function typeIn(box: HTMLElement, text: string): void {
  const editor: unknown = Reflect.get(box, "editor");
  if (!(editor instanceof Editor)) {
    throw new TypeError("Not the ask box.");
  }
  act(() => {
    editor.chain().selectAll().insertContent({ type: "text", text }).run();
  });
}

/** Types the text at the caret, after what the ask box holds. */
export function typeAfter(box: HTMLElement, text: string): void {
  const editor: unknown = Reflect.get(box, "editor");
  if (!(editor instanceof Editor)) {
    throw new TypeError("Not the ask box.");
  }
  act(() => {
    editor.chain().insertContent({ type: "text", text }).run();
  });
}

/** Copies all the ask box holds as HTML, empties it, and pastes the copy back. */
export function copyPasteAll(box: HTMLElement): void {
  const editor: unknown = Reflect.get(box, "editor");
  if (!(editor instanceof Editor)) {
    throw new TypeError("Not the ask box.");
  }
  const html = editor.getHTML();
  act(() => {
    editor.commands.clearContent();
  });
  const clipboardData = {
    files: [],
    types: ["text/html"],
    getData: (type: string) => (type === "text/html" ? html : ""),
  };
  act(() => {
    fireEvent.paste(box, { clipboardData });
  });
}

/** Pastes the text at the caret, as the browser hands plain text from the clipboard. */
export function pasteIn(box: HTMLElement, text: string): void {
  const clipboardData = {
    files: [],
    types: ["text/plain"],
    getData: (type: string) => (type === "text/plain" ? text : ""),
  };
  act(() => {
    fireEvent.paste(box, { clipboardData });
  });
}
