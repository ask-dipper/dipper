// @vitest-environment happy-dom
import type { Metric, SkillSummary } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { appSummary, fakeApi, hubSummary } from "../../../../test/client/fake-api.ts";
import { SearchPalette } from "./palette.tsx";
import { PinsProvider } from "./pins.ts";
import type { Action, Pins } from "./results.ts";

const metric = (name: string, title: string, more: Partial<Metric> = {}): Metric => ({
  name,
  title,
  icon: "chart-line",
  aliases: [],
  targets: [],
  apps: [],
  splitBy: [],
  ...more,
});

const listApps = vi.fn(async () =>
  Promise.resolve([
    appSummary("daily-pulse", "Daily pulse", {
      description: "Yesterday at a glance",
      components: ["Net revenue by week"],
    }),
    appSummary("returns", "Returns"),
    appSummary("margin", "Contribution margin"),
  ]),
);
/** Opening an app counts as the person opening it, so search must never call it. */
const getApp = vi.fn(async () => Promise.reject(new Error("Search opened an app.")));
const listMetrics = vi.fn(async () =>
  Promise.resolve({
    metrics: [
      metric("sales.net_revenue", "Net revenue", {
        description: "Sales after discounts and refunds",
        aliases: ["income"],
      }),
      metric("sales.return_rate", "Return rate", { description: "Returned orders ÷ orders" }),
    ],
    can: { editWording: false, openCalculation: false, addMetric: false },
  }),
);
const listSkills = vi.fn(async (): Promise<SkillSummary[]> =>
  Promise.resolve([
    { name: "weekly-review", kind: "client", description: "Last week against the week before." },
    { name: "promotion-recap", kind: "client", description: "How a promotion did." },
  ]),
);
const api = fakeApi({ listApps, getApp, listMetrics, listSkills });

const ran = vi.fn();
const ACTIONS: readonly Action[] = [
  { id: "settings", title: "Open settings", icon: () => null, run: ran },
  { id: "shortcuts", title: "Keyboard shortcuts", icon: () => null, keys: "?", run: ran },
];
const onOpenChange = vi.fn();

async function open(pins?: Pins, onAsk?: (text: string) => void): Promise<HTMLElement> {
  const palette = (
    <SearchPalette
      open
      onOpenChange={onOpenChange}
      onClosed={vi.fn()}
      api={api}
      actions={ACTIONS}
      onAsk={onAsk}
      top="0.25rem"
    />
  );
  render(pins === undefined ? palette : <PinsProvider value={pins}>{palette}</PinsProvider>);
  await screen.findByRole("option", { name: /Daily pulse/ });
  return screen.getByRole("combobox");
}

const type = (box: HTMLElement, value: string): void => {
  fireEvent.change(box, { target: { value } });
};
const rows = (): string[] =>
  screen.getAllByRole("option").map((row) => row.getAttribute("data-value") ?? "");
const selected = (): string | null | undefined =>
  screen
    .getAllByRole("option")
    .find((row) => row.getAttribute("aria-selected") === "true")
    ?.getAttribute("data-value");

beforeEach(() => {
  window.history.replaceState(null, "", "/");
});

test("with the chat, the first row asks Dipper what was typed, so Enter asks", async () => {
  const onAsk = vi.fn();
  const box = await open(undefined, onAsk);
  expect(box.getAttribute("placeholder")).toBe("Ask dipper or search…");
  // Before anything is typed too, so it's clear the box starts a conversation.
  expect(rows().slice(0, 2)).toEqual(["ask", "app:daily-pulse"]);
  expect(screen.getByRole("option", { name: /Ask dipper/ }).textContent).toMatch(
    /^Ask dipper: anything about your numbers/,
  );
  type(box, "return rate last week");
  expect(rows()).toEqual(["ask"]);
  expect(selected()).toBe("ask");
  expect(screen.getByRole("option", { name: /Ask dipper/ }).textContent).toMatch(
    /^Ask dipper: return rate last week/,
  );
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onAsk).toHaveBeenCalledWith("return rate last week");
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

test("Enter on the ask row with nothing typed opens the chat with nothing sent", async () => {
  const onAsk = vi.fn();
  const box = await open(undefined, onAsk);
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onAsk).toHaveBeenCalledWith("");
});

test("a query that names something picks the best match, and the ask row stays one key up", async () => {
  const box = await open(undefined, vi.fn());
  type(box, "returns");
  // Last in the list, so cmdk's pick is the match, but drawn first by CSS.
  expect(rows().at(-1)).toBe("ask");
  expect(selected()).toBe("app:returns");
  expect(screen.getByText("open")).toBeDefined();
  fireEvent.keyDown(box, { key: "ArrowUp" });
  expect(selected()).toBe("ask");
});

test("a query lists the apps and metrics that match, with each metric's definition", async () => {
  const box = await open();
  type(box, "return");
  expect(rows()).toEqual(["app:returns", "metric:sales.return_rate"]);
  expect(screen.getByRole("option", { name: /Return rate/ }).textContent).toContain(
    "Returned orders ÷ orders",
  );
});

test("a query finds an app by a component's title", async () => {
  const box = await open();
  type(box, "by week");
  const row = await screen.findByRole("option", { name: /Daily pulse/ });
  expect(row.textContent).toContain("Shows “Net revenue by week”");
});

test("opening search opens no app, so it marks none as recently opened", async () => {
  const box = await open();
  type(box, "by week");
  await screen.findByRole("option", { name: /Daily pulse/ });
  expect(listApps).toHaveBeenCalledOnce();
  expect(getApp).not.toHaveBeenCalled();
});

test("says when nothing matches", async () => {
  const box = await open();
  type(box, "zzzz");
  expect(screen.queryAllByRole("option")).toEqual([]);
  expect(screen.getByText("Nothing matches “zzzz”.")).toBeDefined();
});

test("Enter opens the first match", async () => {
  const box = await open();
  type(box, "return");
  await waitFor(() => {
    expect(selected()).toBe("app:returns");
  });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(window.location.pathname).toBe("/apps/returns");
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

test("the arrow keys reach the other rows, and Enter opens the one they are on", async () => {
  const box = await open();
  type(box, "return");
  await waitFor(() => {
    expect(selected()).toBe("app:returns");
  });
  fireEvent.keyDown(box, { key: "ArrowDown" });
  expect(selected()).toBe("metric:sales.return_rate");
  fireEvent.keyDown(box, { key: "ArrowDown" });
  expect(selected()).toBe("app:returns");
  fireEvent.keyDown(box, { key: "ArrowUp" });
  expect(selected()).toBe("metric:sales.return_rate");
  fireEvent.keyDown(box, { key: "Enter" });
  expect(`${window.location.pathname}${window.location.hash}`).toBe("/metrics#sales.return_rate");
});

test("typing more starts from the first row again", async () => {
  const box = await open();
  type(box, "re");
  fireEvent.keyDown(box, { key: "ArrowDown" });
  type(box, "return r");
  await waitFor(() => {
    expect(selected()).toBe("metric:sales.return_rate");
  });
  expect(rows()[0]).toBe("metric:sales.return_rate");
});

test("an action runs on Enter, and shows its own key", async () => {
  const box = await open();
  type(box, "keyboard");
  const row = screen.getByRole("option", { name: /Keyboard shortcuts/ });
  expect(row.querySelector("kbd")?.textContent).toBe("?");
  await waitFor(() => {
    expect(selected()).toBe("action:shortcuts");
  });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(ran).toHaveBeenCalledOnce();
});

test("lists what loaded when a part fails, and says which didn't", async () => {
  listMetrics.mockRejectedValueOnce(new Error("Cube is down."));
  await open();
  expect((await screen.findByRole("alert")).textContent).toBe("Metrics didn't load.");
  expect(rows()).toContain("app:returns");
});

test("with the chat, lists each skill as an action that runs it in a new conversation", async () => {
  const onAsk = vi.fn();
  const box = await open(undefined, onAsk);
  expect(await screen.findByRole("option", { name: /Run weekly review/ })).toBeDefined();
  type(box, "weekly");
  await waitFor(() => {
    expect(selected()).toBe("action:skill:weekly-review");
  });
  expect(screen.getByRole("option", { name: /Run weekly review/ }).textContent).toContain(
    "Last week against the week before.",
  );
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onAsk).toHaveBeenCalledWith("/weekly-review");
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

test("a skill with inputs asks them in the box, and runs only once the required ones are answered", async () => {
  listSkills.mockResolvedValueOnce([
    {
      name: "why-did-this-change",
      kind: "built-in",
      description: "Why a metric moved.",
      inputs: [
        {
          name: "change",
          prompt: "What changed that you would like to understand?",
          required: true,
        },
        { name: "period", prompt: "Over what period?", required: false },
      ],
    },
  ]);
  const onAsk = vi.fn();
  const box = await open(undefined, onAsk);
  type(box, "why did");
  await waitFor(() => {
    expect(selected()).toBe("action:skill:why-did-this-change");
  });
  fireEvent.keyDown(box, { key: "Enter" });
  const answer = await screen.findByRole("textbox", {
    name: /What changed that you would like to understand\?/,
  });
  expect(onOpenChange).not.toHaveBeenCalled();
  fireEvent.keyDown(answer, { key: "Enter" });
  expect(screen.getByRole("alert").textContent).toBe("Answer this to run it.");
  expect(onAsk).not.toHaveBeenCalled();
  fireEvent.change(answer, { target: { value: "sales are down in the last week" } });
  expect(screen.queryByRole("alert")).toBeNull();
  // An Enter that confirms an IME word doesn't answer.
  fireEvent.keyDown(answer, { key: "Enter", isComposing: true });
  expect(screen.queryByRole("textbox", { name: /Over what period\?/ })).toBeNull();
  fireEvent.keyDown(answer, { key: "Enter" });
  const period = await screen.findByRole("textbox", { name: /Over what period\?/ });
  // Optional, so Enter skips it and runs the skill.
  fireEvent.keyDown(period, { key: "Enter" });
  // A second Enter while the box closes doesn't run it again.
  fireEvent.keyDown(period, { key: "Enter" });
  expect(onAsk).toHaveBeenCalledTimes(1);
  expect(onAsk).toHaveBeenCalledWith(
    "/why-did-this-change\n\nWhat changed that you would like to understand?\nsales are down in the last week",
  );
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

test("without the chat, lists no skills, which only the chat runs", async () => {
  const box = await open();
  type(box, "weekly");
  expect(screen.queryAllByRole("option")).toEqual([]);
  expect(listSkills).not.toHaveBeenCalled();
});

test("an app and a hub wear their own icon and color, and a plain gray one without", async () => {
  listApps.mockResolvedValueOnce([
    appSummary("daily-pulse", "Daily pulse", { icon: "activity", color: "sky" }),
    appSummary("returns", "Returns"),
  ]);
  const hubs = fakeApi({
    listApps,
    getApp,
    listMetrics,
    listSkills,
    listHubs: async () =>
      Promise.resolve([hubSummary("sales", "Sales", { icon: "shopping-cart", color: "plum" })]),
  });
  render(
    <SearchPalette
      open
      onOpenChange={onOpenChange}
      onClosed={vi.fn()}
      api={hubs}
      actions={ACTIONS}
      top="0.25rem"
    />,
  );
  const icon = async (name: RegExp): Promise<string> => {
    const row = await screen.findByRole("option", { name });
    return row.querySelector("svg")?.getAttribute("class") ?? "";
  };
  expect(await icon(/Daily pulse/)).toMatch(/lucide-activity.*text-look-sky/);
  expect(await icon(/Sales/)).toMatch(/lucide-shopping-cart.*text-look-plum/);
  expect(await icon(/Returns/)).toMatch(/lucide-layout-dashboard.*text-fg-3/);
});

/** Opens the box while each call that `api` lists in `waiting` has yet to answer. */
function openWaiting(waiting: Partial<typeof api>, onAsk?: (text: string) => void): HTMLElement {
  render(
    <SearchPalette
      open
      onOpenChange={onOpenChange}
      onClosed={vi.fn()}
      api={{ ...api, ...waiting }}
      actions={ACTIONS}
      onAsk={onAsk}
      top="0.25rem"
    />,
  );
  return screen.getByRole("combobox");
}

const never = async (): Promise<never> => new Promise(() => undefined);

test("with the chat, says when nothing matches, under the ask row", async () => {
  const box = await open(undefined, vi.fn());
  type(box, "zzzz");
  expect(rows()).toEqual(["ask"]);
  expect(screen.getByText("Nothing matches “zzzz”.")).toBeDefined();
});

test("with the chat, says it is still looking while the lists load", () => {
  const box = openWaiting({ listApps: never }, vi.fn());
  type(box, "zzzz");
  expect(rows()).toEqual(["ask"]);
  expect(screen.getByText("Looking…")).toBeDefined();
});

test("waits for the hubs, and with the chat the skills, before saying nothing matches", async () => {
  for (const waiting of [{ listHubs: never }, { listSkills: never }]) {
    const box = openWaiting(waiting, vi.fn());
    await screen.findByRole("option", { name: /Daily pulse/ });
    type(box, "zzzz");
    expect(screen.getByText("Looking…")).toBeDefined();
    cleanup();
  }
});

test("keeps what it loaded when the box closes, and shows it at once on opening again", async () => {
  const palette = (shown: boolean) => (
    <SearchPalette
      open={shown}
      onOpenChange={onOpenChange}
      onClosed={vi.fn()}
      api={api}
      actions={ACTIONS}
      top="0.25rem"
    />
  );
  const { rerender } = render(palette(true));
  await screen.findByRole("option", { name: /Daily pulse/ });
  rerender(palette(false));
  await waitFor(() => {
    expect(screen.queryByRole("combobox")).toBeNull();
  });
  // Opening again reads the lists again, for a new app, and shows the last ones meanwhile.
  listApps.mockImplementationOnce(never);
  rerender(palette(true));
  expect(await screen.findByRole("option", { name: /Daily pulse/ })).toBeDefined();
  expect(listApps).toHaveBeenCalledTimes(2);
});
