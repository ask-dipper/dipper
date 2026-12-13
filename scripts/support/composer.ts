/// <reference lib="dom" />
interface Composer {
  readonly take: (data: unknown) => boolean;
  readonly close: () => void;
}

// Serialized into Chrome's isolated world. Reconstruct the submitted text from
// the visible editor before Dipper clears it, including its metric and @ chips.
export function composerText(editor: Element): string {
  const lines = Array.from(editor.children, (paragraph) => {
    const copy = paragraph.cloneNode(true);
    if (!(copy instanceof Element)) {
      return "";
    }
    for (const node of copy.querySelectorAll("[data-metric],[data-type=mention]")) {
      const skill = node.getAttribute("data-skill");
      const metric = node.getAttribute("data-metric");
      const component = node.getAttribute("data-component");
      const words = node.textContent;
      if (skill !== null) {
        node.replaceWith(`/${skill}`);
      } else if (metric !== null) {
        node.replaceWith(`[${words}](metric:${metric})`);
      } else {
        const tag =
          component !== null ? `component:${component}` : node.getAttribute("data-mention");
        const label = words.replace(/^@/, "").replaceAll(/[[\]()]/g, "");
        if (tag !== null) {
          node.replaceWith(`[${label}](${tag})`);
        }
      }
    }
    return copy.textContent;
  });
  return lines.join("\n").trim();
}

// The workspace can post arbitrary messages. Only the extension can observe a
// trusted send, and it can authorize just one matching request in this document.
export function composerSends(
  valid: (value: unknown) => value is Record<string, unknown>,
  textOf: typeof composerText,
): Composer {
  const selector = '.ProseMirror[role="textbox"][contenteditable="true"]';
  let pending: { path: string; text: string; editor: Element; until: number } | undefined;
  const submits = (event: KeyboardEvent | MouseEvent, target: Element, editor: Element): boolean =>
    event instanceof KeyboardEvent
      ? event.key === "Enter" &&
        !event.shiftKey &&
        !event.isComposing &&
        !event.repeat &&
        editor.contains(target)
      : target.closest('button[aria-label="Send"]:enabled') !== null;
  const capture = (event: KeyboardEvent | MouseEvent): void => {
    if (!event.isTrusted || !(event.target instanceof Element) || !document.hasFocus()) {
      return;
    }
    pending = undefined;
    const panel = event.target.closest("[data-dipper-chat]");
    const id = panel?.getAttribute("data-dipper-chat");
    const editor = panel?.querySelector(selector);
    if (typeof id !== "string" || !editor || !submits(event, event.target, editor)) {
      return;
    }
    const text = textOf(editor);
    if (text) {
      pending = {
        path: `/api/chat/conversations/${encodeURIComponent(id)}/messages`,
        text,
        editor,
        until: performance.now() + 1500,
      };
    }
  };
  window.addEventListener("keydown", capture, true);
  window.addEventListener("click", capture, true);
  return {
    take(data: unknown): boolean {
      if (!pending || !valid(data) || data["method"] !== "POST" || data["path"] !== pending.path) {
        return false;
      }
      const send = pending;
      pending = undefined;
      const body = data["body"];
      // Enter may have selected a suggestion instead of sending the question.
      return (
        performance.now() <= send.until &&
        textOf(send.editor) === "" &&
        valid(body) &&
        body["text"] === send.text
      );
    },
    close(): void {
      pending = undefined;
      window.removeEventListener("keydown", capture, true);
      window.removeEventListener("click", capture, true);
    },
  };
}
