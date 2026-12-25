// What any sandboxed frame may tell the page, whether it holds a custom app or a custom component's
// card: that its code failed, and that one of Dipper's shortcuts was pressed in it.
import Type, { type Static } from "typebox";

export const SandboxErrorEvent = Type.Object({
  type: Type.Literal("dipper:error"),
  message: Type.String(),
});

/**
 * A shortcut pressed while the frame holds the keyboard. A frame keeps its key presses to itself,
 * so its code hands over the ones that are Dipper's: ⌘ or Ctrl with K or J.
 */
export const SandboxKeyEvent = Type.Object({
  type: Type.Literal("dipper:key"),
  key: Type.Union([Type.Literal("k"), Type.Literal("j")]),
  metaKey: Type.Boolean(),
  ctrlKey: Type.Boolean(),
  shiftKey: Type.Boolean(),
});
export type SandboxKeyEvent = Static<typeof SandboxKeyEvent>;

/** Presses the frame's shortcut on the page, so search and the chat answer as they do elsewhere. */
export function pressOnPage({ key, metaKey, ctrlKey, shiftKey }: SandboxKeyEvent): void {
  window.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      metaKey,
      ctrlKey,
      shiftKey,
      bubbles: true,
      cancelable: true,
    }),
  );
}
