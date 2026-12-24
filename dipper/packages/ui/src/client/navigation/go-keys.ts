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

/** What a key does that is more than going to a page (shell/go-to.ts). */
export type GoAction =
  "last-app" | "chat" | "new-chat" | "expand-chat" | "close-chat" | "last-chat" | "top" | "bottom";

interface Labeled {
  readonly key: string;
  /** What the hint calls it. */
  readonly name: string;
  /** What the list of shortcuts says it does. "Go to" its name unless it says otherwise. */
  readonly does?: string;
  /** What the person must reach for it to be offered. */
  readonly gate?: keyof Reach;
  /** The keys that count next. */
  readonly then?: readonly GoTo[];
}

interface ToPage extends Labeled {
  readonly to: string;
  /** Whether it takes the place of the page the key before it went to, if that page opened. */
  readonly replace?: true | keyof Reach;
}

interface ToAction extends Labeled {
  readonly run: GoAction;
}

/** A key after G, and where it goes: a page's path, or an action. */
export type GoTo = ToPage | ToAction;

/** Every key after G, in the order the G hint and the list of shortcuts show them. */
const GO_KEYS: readonly GoTo[] = [
  { key: "i", name: "Inbox", to: pathOf({ page: "inbox" }) },
  { key: "h", name: "Home", to: pathOf({ page: "home" }) },
  { key: "a", name: "Apps", to: pathOf({ page: "apps" }) },
  { key: "m", name: "Metrics", to: pathOf({ page: "metrics" }) },
  {
    key: "d",
    name: "Data",
    gate: "data",
    to: "/data",
    then: [
      { key: "h", name: "Data health", to: pathOf({ page: "data-health" }), replace: "data" },
      {
        key: "c",
        name: "Cubes",
        does: "Go to Cubes in Data",
        gate: "data",
        to: "/data",
        replace: true,
      },
      {
        key: "m",
        name: "Models",
        does: "Go to Models in Data",
        gate: "layers",
        to: "/data/models",
        replace: true,
      },
      {
        key: "s",
        name: "Staging",
        does: "Go to Staging in Data",
        gate: "layers",
        to: "/data/staging",
        replace: true,
      },
      {
        key: "r",
        name: "Raw tables",
        does: "Go to Raw tables in Data",
        gate: "layers",
        to: "/data/raw",
        replace: true,
      },
    ],
  },
  {
    key: "s",
    name: "Settings",
    to: pathOf({ page: "settings" }),
    then: [
      {
        key: "p",
        name: "People",
        does: "Go to People in Settings",
        gate: "admin",
        to: "/settings/people",
        replace: true,
      },
      {
        key: "a",
        name: "Appearance",
        does: "Go to Appearance in Settings",
        to: "/settings/appearance",
        replace: true,
      },
      {
        key: "o",
        name: "Groups and scopes",
        does: "Go to Groups and scopes in Settings",
        gate: "admin",
        to: "/settings/groups",
        replace: true,
      },
      {
        key: "u",
        name: "Usage",
        does: "Go to Usage in Settings",
        gate: "admin",
        to: "/settings/usage",
        replace: true,
      },
    ],
  },
  { key: "l", name: "Alerts", to: pathOf({ page: "alerts" }) },
  { key: "b", name: "Last app", does: "Go back to the last app you opened", run: "last-app" },
  {
    key: "j",
    name: "Chat",
    does: "Open the chat",
    gate: "chat",
    run: "chat",
    then: [
      {
        key: "n",
        name: "New chat",
        does: "Open the chat on a new conversation",
        gate: "chat",
        run: "new-chat",
      },
      {
        key: "e",
        name: "Expand chat",
        does: "Expand the chat to a full page, or restore the popup",
        gate: "chat",
        run: "expand-chat",
      },
      { key: "c", name: "Close chat", does: "Close the chat", gate: "chat", run: "close-chat" },
    ],
  },
  {
    key: "r",
    name: "Last chat",
    does: "Reopen your last conversation",
    gate: "chat",
    run: "last-chat",
  },
  { key: "arrowup", name: "Top", does: "Go to the top of the page", run: "top" },
  { key: "arrowdown", name: "Bottom", does: "Go to the bottom of the page", run: "bottom" },
];

/** The keys pressed so far, which the next key adds to: "g", or "gd" after G then D. */
export type Waiting = string;

/** The keys that count after these. */
const keysAfter = (waiting: Waiting): readonly GoTo[] =>
  waiting
    .slice(1)
    .split("")
    .reduce((keys, pressed) => keys.find(({ key }) => key === pressed)?.then ?? [], GO_KEYS);

/** Whether the hint and the list offer it. Without the Data page, D still waits for H. */
export const offers = ({ gate }: GoTo, reach: Reach): boolean => gate === undefined || reach[gate];

/** How a key is written: arrows as arrows, letters in capitals. */
function keyLabel(key: string): string {
  const arrows: Record<string, string> = { arrowup: "↑", arrowdown: "↓" };
  return arrows[key] ?? key.toUpperCase();
}

/** The keys pressed so far, as the hint shows them. */
export const pressedKeys = (waiting: Waiting): readonly string[] => waiting.split("").map(keyLabel);

/** The keys to show in the G hint while waiting for the next press. */
export const hintItems = (waiting: Waiting, reach: Reach): { key: string; name: string }[] =>
  keysAfter(waiting)
    .filter((to) => offers(to, reach))
    .map(({ key, name }) => ({ key: keyLabel(key), name }));

/** The G rows the shortcuts dialog lists, each first key before the ones that follow it. */
export function shortcutRows(reach: Reach): { keys: readonly string[]; does: string }[] {
  const rows = (
    keys: readonly GoTo[],
    before: readonly string[],
  ): ReturnType<typeof shortcutRows> =>
    keys.flatMap((to) => {
      const pressed = [...before, keyLabel(to.key)];
      const does = to.does ?? `Go to ${to.name}`;
      return [
        ...(offers(to, reach) ? [{ keys: pressed, does }] : []),
        ...rows(to.then ?? [], pressed),
      ];
    });
  return rows(GO_KEYS, ["G"]);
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

/** Takes each key press and returns what it did. Any other key drops the wait, and G starts it again. */
export function goKeys(): (event: KeyboardEvent) => Step {
  let armed = Number.NEGATIVE_INFINITY;
  let pressed: Waiting = "";
  return (event) => {
    const inTime = event.timeStamp - armed <= GO_MS;
    armed = Number.NEGATIVE_INFINITY;
    if (!counts(event)) {
      return {};
    }
    const key = event.key.toLowerCase();
    const go = inTime ? keysAfter(pressed).find((to) => to.key === key) : undefined;
    // A G that goes nowhere starts again, even straight after G and a first key.
    if (go === undefined ? key !== "g" : go.then === undefined) {
      return { go };
    }
    armed = event.timeStamp;
    pressed = go === undefined ? "g" : pressed + key;
    return { go, waiting: pressed };
  };
}
