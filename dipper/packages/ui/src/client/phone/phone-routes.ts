// Routes handled natively by Dipper's three-tab phone companion (concept/phone.md).

export type PhoneTab = "pulse" | "inbox" | "chat";

export type PhoneRoute =
  | { readonly kind: "tab"; readonly tab: "pulse" }
  | { readonly kind: "tab"; readonly tab: "inbox"; readonly itemId?: string | undefined }
  | { readonly kind: "tab"; readonly tab: "chat"; readonly conversationId?: string | undefined }
  | { readonly kind: "handoff"; readonly pathname: string };

export const PHONE_TAB_PATH: Readonly<Record<PhoneTab, string>> = {
  pulse: "/",
  inbox: "/inbox",
  chat: "/chat",
};

const INBOX_RE = /^\/inbox(?:\/([^/]+))?$/u;
const CHAT_RE = /^\/chat(?:\/([^/]+))?$/u;

function safeDecode(raw: string): string | undefined {
  try {
    return decodeURIComponent(raw);
  } catch {
    return undefined;
  }
}

function matchItemRoute(clean: string, pattern: RegExp, tab: "inbox" | "chat"): PhoneRoute | null {
  const match = pattern.exec(clean);
  if (match === null) {
    return null;
  }
  if (match[1] === undefined) {
    return { kind: "tab", tab };
  }
  const id = safeDecode(match[1]);
  if (id === undefined) {
    return { kind: "handoff", pathname: clean };
  }
  return tab === "inbox"
    ? { kind: "tab", tab: "inbox", itemId: id }
    : { kind: "tab", tab: "chat", conversationId: id };
}

/** Maps a workspace pathname to either one of the three phone tabs or the desktop-link handoff. */
export function phoneRouteOf(pathname: string): PhoneRoute {
  const clean = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  if (clean === "" || clean === "/") {
    return { kind: "tab", tab: "pulse" };
  }
  return (
    matchItemRoute(clean, INBOX_RE, "inbox") ??
    matchItemRoute(clean, CHAT_RE, "chat") ?? { kind: "handoff", pathname: clean }
  );
}
