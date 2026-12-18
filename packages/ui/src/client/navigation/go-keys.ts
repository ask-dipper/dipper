// G then a key: a letter that goes to a page, opens the chat, or moves the page, within a moment
// (concept/interface.md, "Search"). G then D goes to Data and waits a moment more for H, which
// goes on to Data health, or C, M, S, or R, which go on to a layer of Data; G then S goes to
// Settings and waits for P, A, O, or U, which go on to a section of it; G then J opens the chat and
// waits for N, which starts a new one, E, which expands it to a full page or docks it, or C, which
// closes it.
import { pathOf } from "@dipper/core/browser";
import { isTyping } from "./typing.ts";

/**
 * What the person can reach: the Data page, its models, staging tables, and raw tables (a
 * developer's), Settings' workspace sections (an admin's), and the chat where it is set up.
 */
export interface Reach {
  readonly data: boolean;
  readonly chat: boolean;
  readonly layers: boolean;
  readonly admin: boolean;
}

/** Where a static G-key destination navigates, and whether it replaces the history entry. */
export interface GoRoute {
  readonly path: string;
  readonly replace?: true | keyof Reach | undefined;
}

/**
 * Every G-key destination, in the order the G hint and the list of shortcuts show them: chord
 * prefix, next key, hint label, shortcut description, optional sub-chord, optional permission gate,
 * and optional static route (destinations without a route run a custom action in go-to.ts).
 */
const GO_DESTINATIONS = [
  {
    id: "home",
    after: "g",
    key: "h",
    name: "Home",
    does: "Go to Home",
    route: { path: pathOf({ page: "home" }) },
  },
  {
    id: "apps",
    after: "g",
    key: "a",
    name: "Apps",
    does: "Go to Apps",
    route: { path: pathOf({ page: "apps" }) },
  },
  {
    id: "metrics",
    after: "g",
    key: "m",
    name: "Metrics",
    does: "Go to Metrics",
    route: { path: pathOf({ page: "metrics" }) },
  },
  {
    id: "data",
    after: "g",
    key: "d",
    name: "Data",
    does: "Go to Data",
    leads: "gd",
    gate: "data",
    route: { path: "/data" },
  },
  {
    id: "settings",
    after: "g",
    key: "s",
    name: "Settings",
    does: "Go to Settings",
    leads: "gs",
    route: { path: pathOf({ page: "settings" }) },
  },
  {
    id: "alerts",
    after: "g",
    key: "l",
    name: "Alerts",
    does: "Go to Alerts",
    route: { path: pathOf({ page: "alerts" }) },
  },
  {
    id: "last-app",
    after: "g",
    key: "b",
    name: "Last app",
    does: "Go back to the last app you opened",
  },
  {
    id: "chat",
    after: "g",
    key: "j",
    name: "Chat",
    does: "Open the chat",
    leads: "gj",
    gate: "chat",
  },
  {
    id: "last-chat",
    after: "g",
    key: "r",
    name: "Last chat",
    does: "Reopen your last conversation",
    gate: "chat",
  },
  {
    id: "top",
    after: "g",
    key: "arrowup",
    name: "Top",
    does: "Go to the top of the page",
  },
  {
    id: "bottom",
    after: "g",
    key: "arrowdown",
    name: "Bottom",
    does: "Go to the bottom of the page",
  },
  {
    id: "data-health",
    after: "gd",
    key: "h",
    name: "Data health",
    does: "Go to Data health",
    route: { path: pathOf({ page: "data-health" }), replace: "data" },
  },
  {
    id: "data-cubes",
    after: "gd",
    key: "c",
    name: "Cubes",
    does: "Go to Cubes in Data",
    gate: "data",
    route: { path: "/data", replace: true },
  },
  {
    id: "data-models",
    after: "gd",
    key: "m",
    name: "Models",
    does: "Go to Models in Data",
    gate: "layers",
    route: { path: "/data/models", replace: true },
  },
  {
    id: "data-staging",
    after: "gd",
    key: "s",
    name: "Staging",
    does: "Go to Staging in Data",
    gate: "layers",
    route: { path: "/data/staging", replace: true },
  },
  {
    id: "data-raw",
    after: "gd",
    key: "r",
    name: "Raw tables",
    does: "Go to Raw tables in Data",
    gate: "layers",
    route: { path: "/data/raw", replace: true },
  },
  {
    id: "settings-people",
    after: "gs",
    key: "p",
    name: "People",
    does: "Go to People in Settings",
    gate: "admin",
    route: { path: "/settings/people", replace: true },
  },
  {
    id: "settings-appearance",
    after: "gs",
    key: "a",
    name: "Appearance",
    does: "Go to Appearance in Settings",
    route: { path: "/settings/appearance", replace: true },
  },
  {
    id: "settings-groups",
    after: "gs",
    key: "o",
    name: "Groups and scopes",
    does: "Go to Groups and scopes in Settings",
    gate: "admin",
    route: { path: "/settings/groups", replace: true },
  },
  {
    id: "settings-usage",
    after: "gs",
    key: "u",
    name: "Usage",
    does: "Go to Usage in Settings",
    gate: "admin",
    route: { path: "/settings/usage", replace: true },
  },
  {
    id: "new-chat",
    after: "gj",
    key: "n",
    name: "New chat",
    does: "Open the chat on a new conversation",
    gate: "chat",
  },
  {
    id: "expand-chat",
    after: "gj",
    key: "e",
    name: "Expand chat",
    does: "Expand the chat to a full page, or restore the popup",
    gate: "chat",
  },
  {
    id: "close-chat",
    after: "gj",
    key: "c",
    name: "Close chat",
    does: "Close the chat",
    gate: "chat",
  },
] as const;

export type GoDestination = (typeof GO_DESTINATIONS)[number];

/** Where G then a key goes. */
export type GoTo = GoDestination["id"];

/** What the keys wait for: a key after G, after G then D, after G then S, or after G then J. */
export type Waiting = GoDestination["after"];

/** Destinations that run a custom handler instead of navigating to a fixed path. */
export type CustomGoTo = Exclude<GoDestination, { readonly route: unknown }>["id"];

export function destinationOf(to: GoTo): GoDestination {
  const found = GO_DESTINATIONS.find((dest) => dest.id === to);
  if (found === undefined) {
    throw new Error(`Unknown go destination: ${to}`);
  }
  return found;
}

/** Whether the hint and the list offer it. Without the Data page, D still waits for H. */
export function offers(to: GoTo, reach: Reach): boolean {
  const dest = destinationOf(to);
  return !("gate" in dest) || reach[dest.gate];
}

/** How a key is written: arrows as arrows, letters in capitals. */
function keyLabel(key: string): string {
  const arrows: Record<string, string> = { arrowup: "↑", arrowdown: "↓" };
  return arrows[key] ?? key.toUpperCase();
}

/** The keys pressed so far, as the hint shows them. */
export function pressedKeys(waiting: Waiting): readonly string[] {
  if (waiting === "g") {
    return ["G"];
  }
  const lead = GO_DESTINATIONS.find((dest) => "leads" in dest && dest.leads === waiting);
  return lead === undefined ? ["G"] : ["G", keyLabel(lead.key)];
}

/** The keys to show in the G hint while waiting for the next press. */
export function hintItems(waiting: Waiting, reach: Reach): { key: string; name: string }[] {
  return GO_DESTINATIONS.filter((dest) => dest.after === waiting && offers(dest.id, reach)).map(
    (dest) => ({ key: keyLabel(dest.key), name: dest.name }),
  );
}

/** The G rows the shortcuts dialog lists, each first key before the ones that follow it. */
export function shortcutRows(reach: Reach): { keys: readonly string[]; does: string }[] {
  return GO_DESTINATIONS.filter((dest) => dest.after === "g").flatMap((dest) => {
    const keys = ["G", keyLabel(dest.key)];
    const children =
      "leads" in dest
        ? GO_DESTINATIONS.filter((child) => child.after === dest.leads && offers(child.id, reach))
        : [];
    return [
      ...(offers(dest.id, reach) ? [{ keys, does: dest.does }] : []),
      ...children.map((child) => ({ keys: [...keys, keyLabel(child.key)], does: child.does })),
    ];
  });
}

/** How long after G, or after G and a first key, the next key still counts. */
export const GO_MS = 1800;

/** Whether a press is in a dialog or a menu, where letters pick an item. */
const inMenu = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest("[role=dialog], [role=menu]") !== null;

/**
 * Whether the key press can count: on its own, outside a field, a dialog, and a menu, where
 * letters are typed or pick an item.
 */
function counts(event: KeyboardEvent): boolean {
  const modified = event.metaKey || event.ctrlKey || event.altKey;
  if (modified || event.repeat) {
    return false;
  }
  return !isTyping(event.target) && !inMenu(event.target);
}

/** What a key press did: where it goes, if anywhere, and what the keys wait for after it. */
export interface Step {
  readonly go?: GoTo | undefined;
  readonly waiting?: Waiting | undefined;
}

function nextLead(found: GoDestination | undefined, event: KeyboardEvent): Waiting | undefined {
  if (found !== undefined) {
    return "leads" in found ? found.leads : undefined;
  }
  // A G that goes nowhere starts again, even straight after G and a first key.
  return event.key.toLowerCase() === "g" && !isTyping(event.target) ? "g" : undefined;
}

/** Takes each key press and returns what it did. Any other key drops the wait, and G starts it again. */
export function goKeys(): (event: KeyboardEvent) => Step {
  let armed = Number.NEGATIVE_INFINITY;
  let state: Waiting = "g";
  return (event) => {
    const waiting = event.timeStamp - armed <= GO_MS;
    const now = state;
    armed = Number.NEGATIVE_INFINITY;
    if (!counts(event)) {
      return {};
    }
    const key = event.key.toLowerCase();
    const found = waiting
      ? GO_DESTINATIONS.find((dest) => dest.after === now && dest.key === key)
      : undefined;
    const next = nextLead(found, event);
    if (next !== undefined) {
      armed = event.timeStamp;
      state = next;
    }
    return { go: found?.id, waiting: next };
  };
}
