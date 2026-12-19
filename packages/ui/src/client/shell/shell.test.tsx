import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import type { ReactNode } from "react";
import type { Session } from "../api.ts";
import { NO_CHAT } from "../../../test/client/chat/fake-chat-api.ts";
import { usePins } from "../data/pins.ts";
import { appSummary, fakeApi } from "../../../test/client/fake-api.ts";
import { showHostMode } from "../theme/mode.ts";
import type { Route } from "../navigation/router.tsx";
import { Shell } from "./shell.tsx";
import { TopBarTitle } from "./slot.tsx";

const SAM: Session = {
  current: "sam@acme.com",
  people: [],
  signedIn: true,
  picked: false,
  methods: [],
  admin: false,
  role: "viewer",
  groups: ["everyone"],
  admins: [],
};

const ROUTES: readonly Route[] = [
  { path: "/", page: () => <main>Home page</main>, current: "home" },
  { path: "/apps", page: () => <main>Apps page</main>, current: "apps" },
  {
    path: "/apps/:id",
    page: ({ id }) => (
      <main>
        <TopBarTitle title="Weekly sales" />
        App {id}
      </main>
    ),
  },
  { path: "/settings", page: () => <main>Settings page</main> },
  { path: "/metrics", page: () => <main>Metrics page</main> },
  { path: "/data", page: () => <main>Data page</main> },
  { path: "/data-health", page: () => <main>Data health page</main> },
];

const ADMIN: Session = { ...SAM, admin: true };
const DEVELOPER: Session = { ...SAM, role: "developer" };

/** Presses G, then each letter, on the page. */
const press = (...letters: string[]) => {
  for (const key of ["g", ...letters]) {
    fireEvent.keyDown(document.body, { key });
  }
};
const page = () => screen.getByRole("main").textContent;

const api = fakeApi({
  listApps: async () => Promise.resolve([appSummary("weekly-sales", "Weekly sales")]),
  listMetrics: async () =>
    Promise.resolve({
      metrics: [],
      can: { editWording: false, openCalculation: false, addMetric: false },
    }),
});

function show(path = "/", session = SAM) {
  window.history.replaceState(null, "", path);
  return render(<Shell session={session} api={api} routes={ROUTES} chat={NO_CHAT} />);
}

const pages = () => within(screen.getByRole("navigation", { name: "Pages" }));
const onMac = (mac: boolean) =>
  spyOnGetter(window.navigator, "userAgent").mockReturnValue(
    mac ? "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" : "Mozilla/5.0 (X11; Linux x86_64)",
  );

beforeEach(() => {
  onMac(true);
});
afterEach(() => {
  showHostMode("light");
});

test("keeps each page link's name when only its icon fits beside search", () => {
  show("/");
  expect(pages().getAllByRole("link")).toHaveLength(2);
  for (const name of ["Home", "Apps"]) {
    const link = pages().getByRole("link", { name });
    expect(link.getAttribute("title")).toBe(name);
    expect(within(link).getByText(name).className).toContain("@max-[20rem]/nav:sr-only");
  }
});

test("changes the page under the same top bar, and follows Back", () => {
  show("/");
  const bar = screen.getByRole("banner");
  fireEvent.click(pages().getByRole("link", { name: "Apps" }));
  expect(window.location.pathname).toBe("/apps");
  expect(screen.getByRole("main").textContent).toBe("Apps page");
  expect(screen.getByRole("banner")).toBe(bar);
  expect(pages().getByRole("link", { name: "Apps" }).getAttribute("aria-current")).toBe("page");

  act(() => {
    window.history.replaceState(null, "", "/");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(screen.getByRole("main").textContent).toBe("Home page");
  expect(pages().getByRole("link", { name: "Home" }).getAttribute("aria-current")).toBe("page");
});

test("an app's page puts its name in the top bar, and no link lights up", () => {
  show("/apps/weekly-sales");
  expect(screen.getByRole("main").textContent).toBe("App weekly-sales");
  expect(within(screen.getByRole("banner")).getByText("Weekly sales")).toBeDefined();
  expect(screen.getByRole("banner").querySelector("[aria-current]")).toBeNull();
  fireEvent.click(pages().getByRole("link", { name: "Home" }));
  expect(within(screen.getByRole("banner")).queryByText("Weekly sales")).toBeNull();
});

test("an address with no page says so", () => {
  show("/nowhere");
  expect(screen.getByRole("heading", { name: "This page isn’t available" })).toBeDefined();
  expect(screen.getByRole("banner")).toBeDefined();
  expect(document.title).toBe("Not available · Dipper");
});

test("⌘K opens search and closes it again, and so does clicking the box", async () => {
  show("/");
  expect(screen.queryByRole("combobox")).toBeNull();
  fireEvent.keyDown(document.body, { key: "k", metaKey: true });
  const box = await screen.findByRole("combobox");
  expect(document.activeElement).toBe(box);
  fireEvent.keyDown(box, { key: "k", metaKey: true });
  expect(screen.queryByRole("combobox")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: /Search apps and metrics/ }));
  expect(await screen.findByRole("combobox")).toBeDefined();
});

test("off a Mac, the shortcut is Ctrl+K, and the box says so", async () => {
  onMac(false);
  show("/");
  expect(screen.getByRole("button", { name: /Search apps and metrics/ }).textContent).toContain(
    "Ctrl K",
  );
  fireEvent.keyDown(document.body, { key: "k", metaKey: true });
  expect(screen.queryByRole("combobox")).toBeNull();
  fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
  expect(await screen.findByRole("combobox")).toBeDefined();
});

test("Esc closes search and returns to the box that opened it", async () => {
  show("/");
  const opener = screen.getByRole("button", { name: /Search apps and metrics/ });
  opener.focus();
  fireEvent.click(opener);
  fireEvent.keyDown(await screen.findByRole("combobox"), { key: "Escape" });
  expect(screen.queryByRole("combobox")).toBeNull();
  await waitFor(() => {
    expect(document.activeElement).toBe(opener);
  });
});

test("? lists the keyboard shortcuts", async () => {
  show("/");
  fireEvent.keyDown(document.body, { key: "?", shiftKey: true });
  const list = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
  expect(within(list).getByText("Search apps and metrics").closest("div")?.textContent).toContain(
    "⌘K",
  );
  expect(within(list).getByText("Show this list").closest("div")?.textContent).toContain("?");
  expect(within(list).getByText("Start a new chat").closest("div")?.textContent).toContain("⌘⇧J");
  expect(within(list).getByRole("region", { name: "In search" }).textContent).toBe(
    "In searchMove between results↑↓Open the result↵Close searchesc",
  );
  fireEvent.keyDown(list, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("G then H goes Home, and G then A to Apps", () => {
  show("/settings");
  fireEvent.keyDown(document.body, { key: "g" });
  fireEvent.keyDown(document.body, { key: "a" });
  expect(screen.getByRole("main").textContent).toBe("Apps page");
  fireEvent.keyDown(document.body, { key: "g" });
  fireEvent.keyDown(document.body, { key: "h" });
  expect(screen.getByRole("main").textContent).toBe("Home page");
});

test("G then S, M, or D goes to Settings, Metrics, or Data", () => {
  show("/", DEVELOPER);
  press("s");
  expect(page()).toBe("Settings page");
  press("m");
  expect(page()).toBe("Metrics page");
  press("d");
  expect(page()).toBe("Data page");
});

test("G then D then H goes to Data health in place of Data, so Back skips Data", async () => {
  show("/apps", ADMIN);
  press("d", "h");
  expect(page()).toBe("Data health page");
  act(() => {
    window.history.back();
  });
  await waitFor(() => {
    expect(page()).toBe("Apps page");
  });
});

test("without the Data page, G then D then H opens Data health without replacing the current page", async () => {
  show("/apps");
  press("d");
  expect(page()).toBe("Apps page");
  press("d", "h");
  expect(page()).toBe("Data health page");
  act(() => {
    window.history.back();
  });
  await waitFor(() => {
    expect(page()).toBe("Apps page");
  });
});

test("a letter goes nowhere without G just before it, held with ⌘, or while typing", () => {
  show("/settings");
  const stays = () => {
    expect(screen.getByRole("main").textContent).toBe("Settings page");
  };
  fireEvent.keyDown(document.body, { key: "a" });
  stays();
  fireEvent.keyDown(document.body, { key: "g" });
  fireEvent.keyDown(document.body, { key: "x" });
  fireEvent.keyDown(document.body, { key: "a" });
  stays();
  fireEvent.keyDown(document.body, { key: "g" });
  fireEvent.keyDown(document.body, { key: "a", metaKey: true });
  stays();
  const field = document.createElement("input");
  document.body.append(field);
  fireEvent.keyDown(field, { key: "g" });
  fireEvent.keyDown(field, { key: "a" });
  field.remove();
  stays();
  const early = new KeyboardEvent("keydown", { key: "g", bubbles: true });
  const late = new KeyboardEvent("keydown", { key: "a", bubbles: true });
  spyOnGetter(early, "timeStamp").mockReturnValue(1000);
  spyOnGetter(late, "timeStamp").mockReturnValue(3000);
  fireEvent(document.body, early);
  fireEvent(document.body, late);
  stays();
});

test("the shortcuts list names the keys that go to a page and leave the chat", async () => {
  show("/");
  fireEvent.keyDown(document.body, { key: "?", shiftKey: true });
  const list = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
  expect(within(list).getByText("Go to Home").closest("div")?.textContent).toBe("Go to HomeGH");
  expect(within(list).getByText("Go to Apps").closest("div")?.textContent).toBe("Go to AppsGA");
  expect(within(list).getByText("Go to Data health").closest("div")?.textContent).toBe(
    "Go to Data healthGDH",
  );
  expect(within(list).queryByText("Go to Data")).toBeNull();
  expect(within(list).getByRole("region", { name: "In the chat" }).textContent).toBe(
    "In the chatTake the keyboard out of the chatesc",
  );
});

test("? is a character while typing, not a shortcut", async () => {
  show("/");
  const field = document.createElement("input");
  document.body.append(field);
  fireEvent.keyDown(field, { key: "?" });
  field.remove();
  expect(screen.queryByRole("dialog")).toBeNull();

  fireEvent.keyDown(document.body, { key: "k", metaKey: true });
  fireEvent.keyDown(await screen.findByRole("combobox"), { key: "?" });
  expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull();
  expect(screen.getByRole("combobox")).toBeDefined();
});

test("search's actions open settings, the shortcuts, and switch the mode", async () => {
  show("/");
  fireEvent.keyDown(document.body, { key: "k", metaKey: true });
  fireEvent.click(await screen.findByRole("option", { name: /Open settings/ }));
  expect(screen.getByRole("main").textContent).toBe("Settings page");
  expect(screen.queryByRole("combobox")).toBeNull();

  fireEvent.keyDown(document.body, { key: "k", metaKey: true });
  fireEvent.click(await screen.findByRole("option", { name: /Switch to dark mode/ }));
  expect(document.documentElement.classList.contains("dark")).toBe(true);

  fireEvent.keyDown(document.body, { key: "k", metaKey: true });
  expect(await screen.findByRole("option", { name: /Switch to light mode/ })).toBeDefined();
  fireEvent.click(screen.getByRole("option", { name: /Keyboard shortcuts/ }));
  expect(await screen.findByRole("dialog", { name: "Keyboard shortcuts" })).toBeDefined();
});

test("search's actions open Home, the Apps page, and the Metrics page", async () => {
  show("/settings");
  fireEvent.keyDown(document.body, { key: "k", metaKey: true });
  expect(await screen.findByRole("option", { name: /Open Context/ })).toBeDefined();
  expect(screen.queryByRole("option", { name: /Discover/ })).toBeNull();
  fireEvent.click(await screen.findByRole("option", { name: /Browse apps/ }));
  expect(window.location.pathname).toBe("/apps");
  expect(screen.getByRole("main").textContent).toBe("Apps page");

  fireEvent.keyDown(document.body, { key: "k", metaKey: true });
  fireEvent.click(await screen.findByRole("option", { name: /Go home/ }));
  expect(window.location.pathname).toBe("/");
  expect(screen.getByRole("main").textContent).toBe("Home page");

  fireEvent.keyDown(document.body, { key: "k", metaKey: true });
  fireEvent.click(await screen.findByRole("option", { name: /Browse metrics/ }));
  expect(screen.getByRole("main").textContent).toBe("Metrics page");
});

test("a developer's machine shows who the page is viewed as, and can change it", () => {
  const assign = vi.spyOn(window.location, "assign").mockReturnValue();
  show("/apps/weekly-sales?region=West", {
    ...SAM,
    signedIn: false,
    people: [
      { email: "sam@acme.com", role: "viewer", admin: false },
      { email: "ana@acme.com", role: "editor", admin: true },
      { email: "support@dipper.dev", role: "developer", admin: false, support: true },
    ],
  });
  const strip = screen.getByRole("complementary", { name: "Local development" });
  const picker = within(strip).getByRole("combobox", { name: "Viewing as" });
  expect(picker.textContent).toBe("sam@acme.com · Viewer");
  fireEvent.keyDown(picker, { key: "ArrowDown" });
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
    "sam@acme.com · Viewer",
    "ana@acme.com · Editor, admin",
    "support@dipper.dev · Developer, support",
  ]);
  fireEvent.click(screen.getByRole("option", { name: "ana@acme.com · Editor, admin" }));
  const [to] = assign.mock.calls[0] ?? [];
  expect(String(to)).toBe(
    `${window.location.origin}/apps/weekly-sales?region=West&as=ana%40acme.com`,
  );
});

test("the picker asks for a person when nobody is picked, and is absent off a developer's machine", () => {
  const { unmount } = show("/", {
    ...SAM,
    current: null,
    signedIn: false,
    people: [{ email: "sam@acme.com", role: "viewer", admin: false }],
  });
  const picker = screen.getByRole("combobox", { name: "Viewing as" });
  expect(picker.textContent).toBe("Pick a person");
  unmount();
  show("/");
  expect(screen.queryByRole("combobox", { name: "Viewing as" })).toBeNull();
  expect(screen.queryByRole("complementary")).toBeNull();
});

test("?bar=off hides the local development strip until ?bar=on, unless nobody is picked", () => {
  const local: Session = {
    ...SAM,
    signedIn: false,
    people: [{ email: "sam@acme.com", role: "viewer", admin: false }],
  };
  const strip = () => screen.queryByRole("complementary", { name: "Local development" });
  const chrome = (container: HTMLElement) =>
    container.querySelector<HTMLElement>("div")?.style.getPropertyValue("--chrome");
  try {
    const hidden = show("/apps?bar=off", local);
    expect(strip()).toBeNull();
    expect(chrome(hidden.container)).toBe("3.5rem");
    hidden.unmount();

    // The browser remembers the choice on a later visit.
    const later = show("/apps", local);
    expect(strip()).toBeNull();
    later.unmount();

    // With nobody picked, the strip is the only way to pick someone.
    const nobody = show("/apps", { ...local, current: null });
    expect(strip()).not.toBeNull();
    nobody.unmount();

    const back = show("/apps?bar=on", local);
    expect(strip()).not.toBeNull();
    expect(chrome(back.container)).toBe("6rem");
    back.unmount();
    show("/apps", local);
    expect(strip()).not.toBeNull();
  } finally {
    window.localStorage.clear();
  }
});

test("search lists the person's pinned and recent apps first, and follows a pin made on a page", async () => {
  const pinsApi = fakeApi({
    ...api,
    listApps: async () =>
      Promise.resolve([
        appSummary("weekly-sales", "Weekly sales"),
        appSummary("returns", "Returns"),
        appSummary("margin", "Contribution margin"),
      ]),
    listPins: async () => Promise.resolve([{ id: "margin", pinnedAt: "2026-11-01T12:00:00Z" }]),
    recentApps: async () => Promise.resolve([{ id: "returns", openedAt: "2026-11-09T12:00:00Z" }]),
  });
  function PinsPage(): ReactNode {
    const { setPinned } = usePins(pinsApi);
    const pinSales = (): void => {
      setPinned([{ id: "weekly-sales", pinnedAt: "2026-11-09T13:00:00Z" }]);
    };
    return (
      <main>
        <button type="button" onClick={pinSales}>
          Pin Weekly sales
        </button>
      </main>
    );
  }
  window.history.replaceState(null, "", "/");
  const routes = [{ path: "/", page: () => <PinsPage /> }];
  render(<Shell session={SAM} api={pinsApi} routes={routes} chat={NO_CHAT} />);
  const rows = (): string[] =>
    screen.getAllByRole("option").map((row) => row.getAttribute("data-value") ?? "");
  fireEvent.keyDown(document.body, { key: "k", metaKey: true });
  await screen.findByRole("option", { name: /Weekly sales/ });
  await waitFor(() => {
    expect(rows().slice(0, 3)).toEqual(["app:margin", "app:returns", "app:weekly-sales"]);
  });
  fireEvent.keyDown(document.body, { key: "Escape" });
  fireEvent.click(await screen.findByRole("button", { name: "Pin Weekly sales" }));
  fireEvent.keyDown(document.body, { key: "k", metaKey: true });
  await screen.findByRole("option", { name: /Weekly sales/ });
  expect(rows().slice(0, 3)).toEqual(["app:weekly-sales", "app:returns", "app:margin"]);
});
