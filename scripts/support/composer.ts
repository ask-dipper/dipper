/// <reference lib="dom" />
interface Composer {
  readonly takeAnswer: (data: unknown) => string | undefined;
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

interface Input {
  readonly text: string;
  readonly editor?: Element;
  readonly images: string[];
  readonly files: string[];
}
type Action = { readonly questionsId: string; readonly option: string } | Input;
type Valid = (value: unknown) => value is Record<string, unknown>;

export function clickAction(target: Element): Action | undefined {
  const button = target.closest("button:enabled");
  if (!button) {
    return undefined;
  }
  const questionsId = button
    .closest("[data-dipper-questions]")
    ?.getAttribute("data-dipper-questions");
  if (typeof questionsId === "string") {
    return { questionsId, option: button.getAttribute("data-dipper-option") ?? "" };
  }
  const text = button.getAttribute("data-dipper-next");
  return text === null ? undefined : { text, images: [], files: [] };
}

export function editorAction(
  event: KeyboardEvent | MouseEvent,
  target: Element,
  panel: Element,
  textOf: typeof composerText,
): Input | undefined {
  const editor = panel.querySelector('.ProseMirror[role="textbox"][contenteditable="true"]');
  if (!editor) {
    return undefined;
  }
  if (event instanceof KeyboardEvent) {
    const submits = (key: KeyboardEvent) =>
      key.key === "Enter" && !key.shiftKey && !key.isComposing && !key.repeat;
    if (!submits(event) || !editor.contains(target)) {
      return undefined;
    }
  } else if (!target.closest('button[aria-label="Send"]:enabled')) {
    return undefined;
  }
  const text = textOf(editor);
  const images = Array.from(
    panel.querySelectorAll('[aria-label="Images to send"] img'),
    (img) => img.getAttribute("src") ?? "",
  );
  const files = Array.from(
    panel.querySelectorAll("[data-dipper-file]"),
    (item) => item.getAttribute("data-dipper-file") ?? "",
  );
  return text === "" && images.length + files.length === 0
    ? undefined
    : { editor, text, images, files };
}

export function attached(action: Input, body: Record<string, unknown>, valid: Valid): boolean {
  const images: unknown = body["images"] ?? [];
  const files: unknown = body["files"] ?? [];
  if (
    !Array.isArray(images) ||
    !Array.isArray(files) ||
    images.length !== action.images.length ||
    files.length !== action.files.length
  ) {
    return false;
  }
  return (
    images.every(
      (img: unknown, i) =>
        valid(img) &&
        action.images[i] === `data:${String(img["mimeType"])};base64,${String(img["base64"])}`,
    ) && files.every((file: unknown, i) => valid(file) && action.files[i] === file["name"])
  );
}

interface Gesture {
  readonly path: string;
  readonly action: Action;
  readonly until: number;
}

export function gesture(
  event: KeyboardEvent | MouseEvent,
  target: Element,
  textOf: typeof composerText,
  click: typeof clickAction,
  edit: typeof editorAction,
): Gesture | undefined {
  const panel = target.closest("[data-dipper-chat]");
  const id = panel?.getAttribute("data-dipper-chat");
  if (typeof id !== "string" || !panel) {
    return undefined;
  }
  const button = event instanceof MouseEvent ? click(target) : undefined;
  const action = button ?? edit(event, target, panel, textOf);
  if (!action) {
    return undefined;
  }
  const route = "questionsId" in action ? "answers" : "messages";
  return {
    path: `/api/chat/conversations/${encodeURIComponent(id)}/${route}`,
    action,
    until: performance.now() + 1500,
  };
}

// Only the isolated world observes trusted clicks. Consume each once, scoped
// to the visible conversation, card or exact submitted editor contents.
export function composerSends(
  valid: Valid,
  textOf: typeof composerText,
  click: typeof clickAction,
  edit: typeof editorAction,
  sameAttachments: typeof attached,
  inspect: typeof gesture,
): Composer {
  let pending: Gesture | undefined;
  const capture = (event: KeyboardEvent | MouseEvent): void => {
    if (event.isTrusted && event.target instanceof Element && document.hasFocus()) {
      pending = inspect(event, event.target, textOf, click, edit);
    }
  };
  window.addEventListener("keydown", capture, true);
  window.addEventListener("click", capture, true);
  const take = (data: unknown) => {
    if (!pending || !valid(data) || data["method"] !== "POST" || data["path"] !== pending.path) {
      return undefined;
    }
    const proof = pending;
    pending = undefined;
    const body = data["body"];
    return performance.now() <= proof.until && valid(body)
      ? { action: proof.action, body }
      : undefined;
  };
  return {
    takeAnswer(data) {
      if (!pending || !("questionsId" in pending.action)) {
        return undefined;
      }
      const { questionsId, option } = pending.action;
      return take(data)?.body["questionsId"] === questionsId ? option : undefined;
    },
    take(data) {
      if (!pending || "questionsId" in pending.action) {
        return false;
      }
      const action = pending.action;
      const body = take(data)?.body;
      return (
        body?.["text"] === action.text &&
        (!action.editor || textOf(action.editor) === "") &&
        sameAttachments(action, body, valid)
      );
    },
    close() {
      pending = undefined;
      window.removeEventListener("keydown", capture, true);
      window.removeEventListener("click", capture, true);
    },
  };
}
