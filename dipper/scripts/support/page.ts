/// <reference lib="dom" />
import type { record } from "./relay.ts";
interface Subscription {
  readonly key: string;
  readonly id: string;
  readonly action: "open" | "next" | "close";
}

declare global {
  interface Window {
    dipperSupportEvents: (message: Subscription) => Promise<unknown[]>;
    dipperSupportImage?: (path: string) => Promise<Blob>;
  }
}

// Runs in the hosted tab before its first script. No keys or provider details enter it.
export function connectEvents(origin: string): void {
  if (window !== window.top || location.origin !== origin) {
    return;
  }
  class Events {
    readyState = 0;
    onopen: (() => void) | null = null;
    onmessage: ((event: MessageEvent<string>) => void) | null = null;
    onerror: (() => void) | null = null;
    readonly read: (action: Subscription["action"]) => Promise<unknown[]>;
    constructor(id: string) {
      const key = crypto.randomUUID();
      this.read = async (action) => window.dipperSupportEvents({ id, key, action });
      window.addEventListener("pagehide", this.close, { once: true });
      void this.listen().catch(() => {
        this.close();
        this.onerror?.();
      });
    }
    close = (): void => {
      if (this.readyState === 2) {
        return;
      }
      this.readyState = 2;
      window.removeEventListener("pagehide", this.close);
      void this.read("close").catch(this.onerror);
    };
    async listen(): Promise<void> {
      const open = (): boolean => this.readyState === 1;
      await this.read("open");
      if (this.readyState === 2) {
        return;
      }
      this.readyState = 1;
      this.onopen?.();
      while (open()) {
        const events = await this.read("next");
        if (events.length === 0) {
          throw new Error("Stream ended");
        }
        for (const event of events) {
          if (open()) {
            this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(event) }));
          }
        }
      }
    }
  }
  window.EventSource = new Proxy(window.EventSource, {
    construct(original, args: ConstructorParameters<typeof EventSource>) {
      const url = new URL(String(args[0]), location.href);
      const id = /^\/api\/chat\/conversations\/([^/]+)\/events$/.exec(url.pathname)?.[1];
      return url.origin === origin && id !== undefined
        ? new Events(decodeURIComponent(id))
        : new original(...args);
    },
  });
}

// The web page may request Ask operations. Only an isolated content script may
// answer the native host's identity checks and run workspace commands as the signed-in person.
export function pageRequests(
  origin: string,
  valid: typeof record,
): (data: object) => Promise<unknown> {
  let stopped = false;
  const requests = new Map<string, ReturnType<typeof Promise.withResolvers<unknown>>>();
  window.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (event.source !== window || event.origin !== origin) {
      return;
    }
    const data = event.data;
    if (!valid(data)) {
      return;
    }
    if (data["type"] === "dipper-stop") {
      stopped = true;
      for (const pending of requests.values()) {
        pending.reject(new Error("Developer chat closed."));
      }
      requests.clear();
    } else if (data["type"] === "dipper-result" && typeof data["id"] === "string") {
      requests.get(data["id"])?.resolve(data["value"]);
    }
  });
  return async (data: object): Promise<unknown> => {
    if (stopped) {
      throw new Error("Reopen developer chat from Chrome.");
    }
    const id = crypto.randomUUID();
    const reply = Promise.withResolvers<unknown>();
    requests.set(id, reply);
    window.postMessage({ type: "dipper-request", id, data }, origin);
    try {
      return await reply.promise;
    } finally {
      requests.delete(id);
    }
  };
}

export function connectPage(
  origin: string,
  request: typeof pageRequests,
  events: typeof connectEvents,
  valid: typeof record,
  intercept: typeof interceptChat,
): void {
  if (window !== window.top || location.origin !== origin) {
    return;
  }
  const marker = "dipper-pi";
  if (location.hash === `#${marker}`) {
    sessionStorage.setItem(marker, "on");
    history.replaceState(history.state, "", location.pathname + location.search);
  }
  if (sessionStorage.getItem(marker) !== "on") {
    return;
  }
  const call = request(origin, valid);
  window.dipperSupportEvents = async (watch) => {
    const answer = await call({ watch });
    if (!Array.isArray(answer)) {
      throw new Error("Developer stream unavailable.");
    }
    const values: unknown[] = answer;
    return values;
  };
  // The browser loads <img> URLs outside fetch. Supply a local blob for
  // images in this tab so even a history reload never asks the workspace.
  window.dipperSupportImage = async (path) => {
    const reply = await call({ method: "GET", path });
    const image: unknown = valid(reply) && reply["ok"] === true ? reply["result"] : null;
    if (
      !valid(image) ||
      typeof image["base64"] !== "string" ||
      typeof image["mimeType"] !== "string"
    ) {
      throw new Error("Image unavailable.");
    }
    const bytes = Uint8Array.from(atob(image["base64"]), (letter) => letter.charCodeAt(0));
    return new Blob([bytes], { type: image["mimeType"] });
  };
  events(origin);
  intercept(origin, call);
}

export function interceptChat(origin: string, call: ReturnType<typeof pageRequests>): void {
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.origin !== origin) {
      return original(input, init);
    }
    if (/^\/api\/commands\/conversation\./i.test(decodeURIComponent(url.pathname))) {
      return Response.json(
        { ok: false, error: { code: "forbidden", message: "This tab uses developer chat only." } },
        { status: 403 },
      );
    }
    if (!/^\/api\/chat(?:\/|$)/i.test(url.pathname)) {
      const result = await original(input, init);
      if (url.pathname === "/api/auth/sign-out" && result.ok) {
        window.postMessage({ type: "dipper-end" }, origin);
      }
      return result;
    }
    const req = new Request(input, init);
    const text = await req.text();
    const body: unknown = text ? JSON.parse(text) : {};
    const value = await call({ method: req.method, path: url.pathname + url.search, body });
    return Response.json(value);
  };
}
