// Runs in the Chrome extension service worker. A session rule is both the tab
// binding and a browser-level stop on accidental hosted chat requests.
import type { frames } from "./frames.ts";
import type { Port, record } from "./relay.ts";

interface Rule {
  readonly id: number;
  readonly action: { readonly type: "block" };
  readonly condition: { readonly tabIds: readonly number[]; readonly urlFilter: string };
}
interface Listener<T> {
  addListener: (fn: (arg: T) => void) => void;
}
declare const chrome: {
  readonly action: {
    readonly onClicked: Listener<unknown>;
    readonly setBadgeText: (value: { tabId: number; text: string }) => Promise<void>;
    readonly setTitle: (value: { tabId: number; title: string }) => Promise<void>;
  };
  readonly runtime: {
    readonly connectNative: (host: string) => Port;
    readonly onConnect: Listener<Port>;
    readonly onInstalled: Listener<{ reason: string }>;
    readonly onMessage: {
      addListener: (
        fn: (data: unknown, sender: { url?: string; tab?: { id?: number } }) => void,
      ) => void;
    };
    readonly getURL: (path: string) => string;
  };
  readonly tabs: {
    readonly create: (details: { url: string }) => Promise<{ id?: number }>;
    readonly update: (id: number, details: { active?: boolean; url?: string }) => Promise<unknown>;
    readonly remove: (id: number) => Promise<void>;
    readonly onRemoved: Listener<number>;
  };
  readonly declarativeNetRequest: {
    readonly updateSessionRules: (changes: {
      addRules?: Rule[];
      removeRuleIds: number[];
    }) => Promise<void>;
    readonly getSessionRules: () => Promise<Rule[]>;
  };
};

interface TabControl {
  readonly current: () => Promise<number | undefined>;
  readonly badge: (id: number, text: string, title: string) => Promise<void>;
}

export function developerTabs(origin: string, binding: ReturnType<typeof tabBinding>): TabControl {
  const rules = chrome.declarativeNetRequest;
  const badge = async (tabId: number, text: string, title: string): Promise<void> => {
    await chrome.action.setTitle({ tabId, title });
    await chrome.action.setBadgeText({ tabId, text });
  };
  const start = async (launcher?: number): Promise<void> => {
    const existing = await binding.activate();
    if (existing !== undefined) {
      if (launcher !== undefined && launcher !== existing) {
        await chrome.tabs.remove(launcher);
      }
      return;
    }
    const id = launcher ?? (await chrome.tabs.create({ url: "about:blank" })).id;
    if (id === undefined) {
      return;
    }
    await rules.updateSessionRules({
      removeRuleIds: [1, 2],
      addRules: ["/api/chat", "/api/commands/conversation"].map((path, place): Rule => ({
        id: place + 1,
        action: { type: "block" },
        condition: { tabIds: [id], urlFilter: `|${origin}${path}` },
      })),
    });
    await badge(id, "…", "Dipper Pi · Waiting for your developer sign-in");
    await chrome.tabs.update(id, { url: `${origin}/#dipper-pi` });
  };
  let opening = false;
  const open = (launcher?: number): void => {
    if (opening) {
      return;
    }
    opening = true;
    binding.change(async () => {
      try {
        await start(launcher);
      } finally {
        opening = false;
      }
    });
  };
  chrome.action.onClicked.addListener(() => {
    open();
  });
  chrome.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === "install") {
      open();
    }
  });
  chrome.runtime.onMessage.addListener((data, sender) => {
    if (data === "start" && sender.url === chrome.runtime.getURL("start.html")) {
      open(sender.tab?.id);
    }
  });
  return { current: binding.current, badge };
}

interface Connections {
  native?: Port | undefined;
  page?: Port | undefined;
}

export function acceptPage(
  origin: string,
  valid: typeof record,
  ports: Connections,
  tabs: TabControl,
  connect: (id: number) => Port,
): void {
  chrome.runtime.onConnect.addListener((port) => {
    const sender = port.sender;
    const id = sender?.tab?.id;
    if (id === undefined || sender?.frameId !== 0 || sender.origin !== origin) {
      port.disconnect();
      return;
    }
    let gone = false;
    const ready = tabs.current().then((active) => {
      if (gone || active !== id) {
        port.disconnect();
        return;
      }
      if (ports.page) {
        ports.native?.postMessage({ type: "pause" });
      }
      ports.page?.disconnect();
      ports.page = port;
      ports.native ??= connect(id);
      ports.native.postMessage({ type: "connect" });
    });
    port.onDisconnect.addListener(() => {
      gone = true;
      if (ports.page !== port) {
        return;
      }
      ports.page = undefined;
      ports.native?.postMessage({ type: "pause" });
    });
    port.onMessage.addListener((value) => {
      void ready.then(() => {
        if (ports.page !== port || !valid(value)) {
          return;
        }
        if (value["type"] === "end") {
          void chrome.tabs.remove(id);
        } else {
          ports.native?.postMessage(value);
        }
      });
    });
  });
}

export function nativePort(
  host: string,
  framing: typeof frames,
): { pipe: Port; wire: ReturnType<typeof frames> } {
  const native = chrome.runtime.connectNative(host);
  const wire = framing();
  return {
    pipe: {
      onMessage: native.onMessage,
      onDisconnect: native.onDisconnect,
      disconnect: () => {
        native.disconnect();
      },
      postMessage: (message) => {
        wire.send(message, (part) => {
          native.postMessage(part);
        });
      },
    },
    wire,
  };
}

export function tabBinding(ports: Connections): {
  readonly current: () => Promise<number | undefined>;
  readonly activate: () => Promise<number | undefined>;
  readonly change: (run: () => Promise<void>) => void;
} {
  // Cleanup and launch share rule 1. Finish each read and write before the next
  // transition, even if the previous tab operation failed.
  let pending = Promise.resolve();
  const change = (run: () => Promise<void>): void => {
    pending = pending.then(run, run);
  };
  const rules = chrome.declarativeNetRequest;
  const current = async () => (await rules.getSessionRules())[0]?.condition.tabIds[0];
  const disconnect = () => {
    ports.page = undefined;
    const old = ports.native;
    ports.native = undefined;
    old?.disconnect();
  };
  chrome.tabs.onRemoved.addListener((id) => {
    change(async () => {
      if (id === (await current())) {
        disconnect();
        await rules.updateSessionRules({ removeRuleIds: [1, 2] });
      }
    });
  });
  const activate = async () => {
    const id = await current();
    if (id === undefined) {
      return undefined;
    }
    try {
      await chrome.tabs.update(id, { active: true });
      return id;
    } catch (error) {
      // A session rule can outlive its tab. Never unprotect a live tab on other errors.
      if (!(error instanceof Error) || error.message !== `No tab with id: ${String(id)}.`) {
        throw error;
      }
      disconnect();
      return undefined;
    }
  };
  return { current, activate, change };
}

export function worker(
  origin: string,
  host: string,
  valid: typeof record,
  tabs: typeof developerTabs,
  accept: typeof acceptPage,
  framing: typeof frames,
  outbound: typeof nativePort,
  binding: typeof tabBinding,
): void {
  const ports: Connections = {};
  const control = tabs(origin, binding(ports));
  const { badge } = control;
  function connect(id: number): Port {
    const { pipe, wire } = outbound(host, framing);
    const receive = (value: unknown): void => {
      if (ports.native !== pipe || !valid(value)) {
        return;
      }
      if (value["type"] === "end") {
        void chrome.tabs.remove(id);
      } else if (value["type"] === "sign-in") {
        void badge(id, "…", "Dipper Pi · Check your developer sign-in");
      } else if (value["type"] === "ready") {
        void badge(id, "PI", "Dipper Pi · Ask on this Mac");
      } else {
        ports.page?.postMessage(value);
      }
    };
    pipe.onMessage.addListener((part) => {
      try {
        wire.read(part, receive);
      } catch {
        pipe.disconnect();
        ports.page?.disconnect();
      }
    });
    pipe.onDisconnect.addListener(() => {
      if (ports.native !== pipe) {
        return;
      }
      ports.native = undefined;
      ports.page?.disconnect();
      ports.page = undefined;
      void badge(id, "OFF", "Dipper Pi stopped · Close this tab and reopen it from the extension");
    });
    return pipe;
  }
  accept(origin, valid, ports, control, connect);
}
