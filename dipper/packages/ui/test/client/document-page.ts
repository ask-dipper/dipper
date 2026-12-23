// Writes on a Notebook page in a test as a person does: the caret in a block, then keys.
import { act, fireEvent, screen } from "@testing-library/react";
import { Editor } from "@tiptap/react";
import { findBlock } from "../../src/client/document/document-schema.ts";

/** The page's editor. */
export function page(): Editor {
  const element = screen.getByRole("textbox", { name: "Document" });
  const editor: unknown = "editor" in element ? element.editor : undefined;
  if (!(editor instanceof Editor)) {
    throw new Error("The page has no editor");
  }
  return editor;
}

/** The drawn block with this ID. */
export function block(id: string): HTMLElement {
  const found = page().view.dom.querySelector(`[data-block="${id}"]`);
  if (!(found instanceof HTMLElement)) {
    throw new Error(`There is no block ${id}`);
  }
  return found;
}

/** Each block as its type and its words. */
export function lines(): string[] {
  return [...page().view.dom.querySelectorAll("[data-block]")].map((row) => {
    const words = row.querySelector(".doc-writing")?.textContent ?? "";
    return `${row.getAttribute("data-block-type") ?? ""}: ${words}`.trim();
  });
}

/** Puts the caret in a block, after this many characters or at its end. */
export function caretIn(id: string, offset?: number): void {
  const { state, view, commands } = page();
  const at = findBlock(state.doc, id);
  if (at === undefined) {
    throw new Error(`There is no block ${id}`);
  }
  act(() => {
    view.focus();
    const start = at.pos + (at.node.isTextblock ? 1 : 2);
    commands.setTextSelection(start + (offset ?? at.node.textContent.length));
  });
}

/** The block with the caret, and how far into its words it is. */
export function caret(): readonly [string, number] {
  const { $head } = page().state.selection;
  return [String($head.node(1).attrs["id"]), $head.parentOffset];
}

/** Types at the caret, one letter at a time. */
export function type(words: string): void {
  const { view } = page();
  act(() => {
    for (const letter of words) {
      const { from, to } = view.state.selection;
      const plain = () => view.state.tr.insertText(letter, from, to);
      if (view.someProp("handleTextInput", (f) => f(view, from, to, letter, plain)) !== true) {
        view.dispatch(plain());
      }
    }
  });
}

/** Presses a key on the page. Returns whether the browser's own answer to it still runs. */
export function press(key: string, held: { ctrlKey?: boolean; shiftKey?: boolean } = {}): boolean {
  return fireEvent.keyDown(page().view.dom, { key, ...held });
}

/** Leaves the page, which saves what was typed. */
export function leave(): void {
  act(() => {
    page().view.dom.blur();
  });
}
