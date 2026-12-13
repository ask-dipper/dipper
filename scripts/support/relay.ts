/// <reference lib="dom" />
import type {
  composerSends,
  composerText,
  clickAction,
  editorAction,
  attached,
  gesture,
} from "./composer.ts";
// This script runs in Chrome's isolated world. Never let the page choose an
// endpoint, supply command responses, or see requests for session verification.
export interface Port {
  readonly sender?: {
    readonly origin?: string;
    readonly frameId?: number;
    readonly tab?: { readonly id?: number };
  };
  readonly onMessage: { addListener: (fn: (value: unknown) => void) => void };
  readonly onDisconnect: { addListener: (fn: () => void) => void };
  readonly postMessage: (message: object) => void;
  readonly disconnect: () => void;
}
declare const chrome: { runtime: { connect: (options: { name: string }) => Port } };

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export async function workspaceRead(
  origin: string,
  name: unknown,
  input: unknown,
): Promise<unknown> {
  const options: RequestInit = { credentials: "same-origin", redirect: "error", cache: "no-store" };
  let path = "/api/session";
  if (name !== undefined) {
    if (typeof name !== "string" || !/^\w+(?:\.\w+)*$/.test(name)) {
      return null;
    }
    path = `/api/support/${name}`;
    options.method = "POST";
    options.headers = { "content-type": "application/json" };
    options.body = JSON.stringify(input);
  }
  try {
    const response = await window.fetch(origin + path, options);
    if (!response.ok) {
      return null;
    }
    const result: unknown = await response.json();
    return result;
  } catch {
    return null;
  }
}

export function relay(
  origin: string,
  valid: typeof record,
  read: typeof workspaceRead,
  capture: typeof composerSends,
  textOf: typeof composerText,
  click: typeof clickAction,
  edit: typeof editorAction,
  uploads: typeof attached,
  inspect: typeof gesture,
): void {
  if (location.origin !== origin || window !== window.top) {
    return;
  }
  if (location.hash !== "#dipper-pi" && sessionStorage.getItem("dipper-pi") !== "on") {
    return;
  }
  const port = chrome.runtime.connect({ name: "developer" });
  const composer = capture(valid, textOf, click, edit, uploads, inspect);
  const forward = (event: MessageEvent<unknown>): void => {
    if (event.source !== window || event.origin !== origin || !valid(event.data)) {
      return;
    }
    const { type, id, data } = event.data;
    if (type === "dipper-request" && typeof id === "string") {
      port.postMessage({
        type: "page",
        id,
        data,
        fromComposer: composer.take(data),
        choice: composer.takeAnswer(data),
      });
    } else if (type === "dipper-end") {
      port.postMessage({ type: "end" });
    }
  };
  window.addEventListener("message", forward);
  let active = true;
  port.onDisconnect.addListener(() => {
    active = false;
    composer.close();
    window.removeEventListener("message", forward);
    window.postMessage({ type: "dipper-stop" }, origin);
  });
  port.onMessage.addListener((message) => {
    if (!valid(message)) {
      return;
    }
    const { type, id, name, input, value } = message;
    if (type === "result") {
      window.postMessage({ type: "dipper-result", id, value }, origin);
    } else if (type === "workspace") {
      void read(origin, name, input).then((answer) => {
        if (active) {
          port.postMessage({ type: "reply", id, value: answer });
        }
      });
    }
  });
}
