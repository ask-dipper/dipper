// Every G shortcut, by the keys pressed: where it goes, its hint, and its line in the shortcuts.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "bun:test";
import type { ReactNode } from "react";
import { usePanelAsks } from "../chat/panel-size.ts";
import { useGoHint } from "../navigation/go-hint.tsx";
import type { Reach } from "../navigation/go-keys.ts";
import { useGlobalKeys } from "../navigation/keys.ts";
import { useGo } from "./go-to.ts";
import { ShortcutsDialog } from "./shortcuts.tsx";

const ALL: Reach = { data: true, chat: true, layers: true, admin: true };
const NONE: Reach = { data: false, chat: false, layers: false, admin: false };

/** The keys after G, the hint's name, the shortcut's words, and what happens. */
const KEYS: readonly (readonly [string, string, string, string])[] = [
  ["I", "Inbox", "Go to Inbox", "push /inbox"],
  ["H", "Home", "Go to Home", "push /"],
  ["A", "Apps", "Go to Apps", "push /apps"],
  ["M", "Metrics", "Go to Metrics", "push /metrics"],
  ["D", "Data", "Go to Data", "push /data"],
  ["D H", "Data health", "Go to Data health", "replace /data-health"],
  ["D C", "Cubes", "Go to Cubes in Data", "replace /data"],
  ["D M", "Models", "Go to Models in Data", "replace /data/models"],
  ["D S", "Staging", "Go to Staging in Data", "replace /data/staging"],
  ["D R", "Raw tables", "Go to Raw tables in Data", "replace /data/raw"],
  ["S", "Settings", "Go to Settings", "push /settings"],
  ["S P", "People", "Go to People in Settings", "replace /settings/people"],
  ["S A", "Appearance", "Go to Appearance in Settings", "replace /settings/appearance"],
  ["S O", "Groups and scopes", "Go to Groups and scopes in Settings", "replace /settings/groups"],
  ["S U", "Usage", "Go to Usage in Settings", "replace /settings/usage"],
  ["L", "Alerts", "Go to Alerts", "push /alerts"],
  ["B", "Last app", "Go back to the last app you opened", "push /apps/weekly"],
  ["J", "Chat", "Open the chat", 'ask ""'],
  ["J N", "New chat", "Open the chat on a new conversation", "new chat"],
  ["J E", "Expand chat", "Expand the chat to a full page, or restore the popup", "panel toggle"],
  ["J C", "Close chat", "Close the chat", "toggle chat"],
  ["R", "Last chat", "Reopen your last conversation", "open c1"],
  ["↑", "Top", "Go to the top of the page", "scroll 0"],
  ["↓", "Bottom", "Go to the bottom of the page", "scroll 900"],
];

const nothing = () => undefined;
let did: string[] = [];
const say = (what: string) => did.push(what);
const last = {
  id: "c1",
  title: "Last week",
  createdAt: "2026-11-02T14:00:00.000Z",
  updatedAt: "2026-11-02T14:00:00.000Z",
  unread: false,
};

function Harness({ reach, list = false }: { readonly reach: Reach; readonly list?: boolean }) {
  const chat = reach.chat
    ? {
        ask: (text: string) => say(`ask ${JSON.stringify(text)}`),
        startNew: () => say("new chat"),
        toggle: () => say("toggle chat"),
        page: {
          conversations: [last],
          ask: nothing,
          open: (id: string) => say(`open ${id}`),
        },
      }
    : { ask: undefined, startNew: undefined, toggle: undefined, page: undefined };
  const onGo = useGo({ ...reach, dock: { ...chat, open: true } }, PLACE);
  const [hint, onWaiting] = useGoHint(reach);
  usePanelAsks((ask) => say(`panel ${ask}`));
  useGlobalKeys({ onSearch: nothing, onHelp: nothing, onGo, onWaiting });
  return (
    <>
      <input />
      {hint}
      {list ? <Shortcuts reach={reach} /> : null}
    </>
  );
}
const PLACE = { pathname: "/apps/orders", recent: ["orders", "weekly"] };

const Shortcuts = ({ reach }: { readonly reach: Reach }): ReactNode => (
  <ShortcutsDialog reach={reach} open onOpenChange={nothing} onClosed={nothing} />
);

const ARROWS: Readonly<Record<string, string>> = { "↑": "ArrowUp", "↓": "ArrowDown" };
const press = (key: string, on: Element = document.body): boolean =>
  fireEvent.keyDown(on, { key: ARROWS[key] ?? key.toLowerCase() });
const pressAll = (keys: string): void => {
  for (const key of keys.split(" ")) {
    press(key);
  }
};
/** What the hint offers, such as "H Home". Undefined without a hint. */
const offered = (): string[] | undefined => {
  const hint = screen.queryByRole("status");
  return hint === null
    ? undefined
    : within(hint)
        .getAllByRole("listitem")
        .map((item) => [...item.childNodes].map((node) => node.textContent).join(" "));
};
/** The keys that show in the hint after `lead`, from the table above. */
const after = (lead: string): string[] =>
  KEYS.filter(([keys]) => keys.split(" ").slice(0, -1).join(" ") === lead).map(
    ([keys, name]) => `${keys.split(" ").at(-1) ?? ""} ${name}`,
  );

beforeEach(() => {
  did = [];
  vi.spyOn(window.history, "pushState").mockImplementation((_state, _title, to) => {
    say(`push ${String(to)}`);
  });
  vi.spyOn(window.history, "replaceState").mockImplementation((_state, _title, to) => {
    say(`replace ${String(to)}`);
  });
  Object.defineProperty(document.documentElement, "scrollHeight", {
    value: 900,
    configurable: true,
  });
  window.scrollTo = (to?: unknown) => {
    if (typeof to === "object" && to !== null && "top" in to) {
      say(`scroll ${String(to.top)}`);
    }
  };
});

describe("G then a key", () => {
  it.each([...KEYS])("G %s goes to %s", (keys, _name, _does, action) => {
    render(<Harness reach={ALL} />);
    pressAll(`G ${keys}`);
    expect(did.at(-1)).toBe(action);
    expect(did).toHaveLength(keys.split(" ").length);
  });

  it("hints at the keys that count next, under the keys pressed", () => {
    render(<Harness reach={ALL} />);
    for (const [lead, spoken] of [
      ["", "G pressed"],
      ["D", "G then D pressed"],
      ["S", "G then S pressed"],
      ["J", "G then J pressed"],
    ] as const) {
      pressAll(`x G ${lead}`.trim());
      expect(offered()?.toSorted()).toEqual(after(lead).toSorted());
      expect(screen.getByLabelText(spoken)).toBeDefined();
    }
    press("x");
    expect(offered()).toBeUndefined();
  });

  it("keeps the hint's own order", () => {
    render(<Harness reach={ALL} />);
    press("g");
    expect(
      offered()
        ?.map((item) => item[0])
        .join(""),
    ).toBe("IHAMDSLBJR↑↓");
  });

  it("lists each shortcut after the key that leads to it", () => {
    render(<Harness reach={ALL} list />);
    const rows = screen.getAllByRole("term").map((term) => {
      const keys = [...(term.nextElementSibling?.children ?? [])].map((key) => key.textContent);
      return `${keys.join(" ")}: ${term.textContent}`;
    });
    expect(rows.filter((row) => row.startsWith("G "))).toEqual(
      KEYS.map(([keys, , does]) => `G ${keys}: ${does}`),
    );
  });

  it("offers a person without data, chat, or admin only what they can reach", () => {
    render(<Harness reach={NONE} list />);
    const words = screen.getAllByRole("term").map((term) => term.textContent);
    expect(KEYS.filter(([, , does]) => words.includes(does)).map(([keys]) => keys)).toEqual([
      "I",
      "H",
      "A",
      "M",
      "D H",
      "S",
      "S A",
      "L",
      "B",
      "↑",
      "↓",
    ]);
  });

  it("leaves the pages a person can't reach alone, but still waits after D for H", () => {
    render(<Harness reach={NONE} />);
    pressAll("G D");
    expect(did).toEqual([]);
    expect(offered()).toEqual(["H Data health"]);
    press("H");
    expect(did).toEqual(["push /data-health"]);
    did = [];
    pressAll("G D C G D M G D S G D R G J N G J C G R");
    expect(did).toEqual([]);
    pressAll("G S P G S O G S U");
    expect(did).toEqual(["push /settings", "push /settings", "push /settings"]);
  });

  it("takes the press, starts again on G, and drops the wait on any other key", () => {
    render(<Harness reach={ALL} />);
    expect(press("g")).toBe(true);
    expect(press("h")).toBe(false);
    did = [];
    pressAll("h G x h G D G m");
    expect(did).toEqual(["push /data", "push /metrics"]);
  });

  it("ignores letters typed in a field, held with a modifier, or pressed too late", () => {
    render(<Harness reach={ALL} />);
    press("g", screen.getByRole("textbox"));
    press("h");
    press("g");
    fireEvent.keyDown(document.body, { key: "h", metaKey: true });
    press("h");
    press("g");
    const late = new KeyboardEvent("keydown", { key: "h", bubbles: true });
    Object.defineProperty(late, "timeStamp", { value: performance.now() + 1801 });
    fireEvent(document.body, late);
    expect(did).toEqual([]);
  });
});
