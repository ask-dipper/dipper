/// <reference lib="dom" />
interface Composer {
  readonly takeAnswer: (data: unknown) => string | undefined;
  readonly take: (data: unknown) => boolean | "opening";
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
  readonly text: string | undefined;
  readonly editor?: Element;
  readonly images: string[];
  readonly files: string[];
}
type Action = { readonly questionsId: string; readonly option: string } | Input;
type Valid = (value: unknown) => value is Record<string, unknown>;

export function clickAction(
  target: Element,
  event: MouseEvent | KeyboardEvent,
): Action | undefined {
  const selected = () =>
    target.closest("[cmdk-root]")?.querySelector("[role=option][aria-selected=true]") ??
    target.closest("[role=menuitem],input[data-dipper-launch]");
  const button =
    event instanceof MouseEvent
      ? target.closest("button:enabled,[role=menuitem],[role=option]")
      : event.key === "Enter" && !event.isComposing
        ? selected()
        : undefined;
  if (!button) {
    return undefined;
  }
  if (button.hasAttribute("data-dipper-launch")) {
    // Page shortcuts can generate the opening text after a workspace read.
    return { text: undefined, images: [], files: [] };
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
  readonly matches: (path: unknown) => boolean;
  readonly opening: boolean;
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
  const box = panel ?? target.closest("[data-dipper-composer]");
  const button = click(target, event);
  const action = button ?? (box ? edit(event, target, box, textOf) : undefined);
  if (!action) {
    return undefined;
  }
  const id = panel?.getAttribute("data-dipper-chat") ?? "";
  if (id === "" || target.closest("[data-dipper-launch]")) {
    return {
      opening: true,
      matches: (path) =>
        typeof path === "string" && /^\/api\/chat\/conversations\/[^/]+\/messages$/.test(path),
      action,
      until: performance.now() + 5000,
    };
  }
  const route = "questionsId" in action ? "answers" : "messages";
  return {
    opening: false,
    matches: (path) => path === `/api/chat/conversations/${encodeURIComponent(id)}/${route}`,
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
  const matches = (action: Input, body: Record<string, unknown>) => {
    if (action.text === undefined) {
      return body["typed"] === undefined;
    }
    return action.text === body["text"] && (!action.editor || textOf(action.editor) === "");
  };
  const take = (data: unknown) => {
    if (!pending || !valid(data) || data["method"] !== "POST" || !pending.matches(data["path"])) {
      return undefined;
    }
    const proof = pending;
    pending = undefined;
    const body = data["body"];
    return performance.now() <= proof.until && valid(body) ? body : undefined;
  };
  return {
    takeAnswer(data) {
      if (!pending || !("questionsId" in pending.action)) {
        return undefined;
      }
      const { questionsId, option } = pending.action;
      return take(data)?.["questionsId"] === questionsId ? option : undefined;
    },
    take(data) {
      if (!pending || "questionsId" in pending.action) {
        return false;
      }
      const { action, opening } = pending;
      const body = take(data);
      if (!body || !matches(action, body) || !sameAttachments(action, body, valid)) {
        return false;
      }
      return opening ? "opening" : true;
    },
    close() {
      pending = undefined;
      window.removeEventListener("keydown", capture, true);
      window.removeEventListener("click", capture, true);
    },
  };
}
