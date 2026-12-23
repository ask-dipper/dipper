// A custom component's card (concept/custom-components.md): what the page sends its frame, what it
// takes back, and the states it shows. The frame itself runs only in a real browser, so these
// tests speak for it.
import { afterEach, beforeEach, expect, it } from "bun:test";
import type { App, CustomComponent, DatasetResult } from "@dipper/core/browser";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { ComponentForm } from "../components/edit/form.tsx";
import type { AppOp } from "@dipper/core/browser";
import type { Load } from "../data/load.ts";
import { ReadyProvider } from "../data/ready.tsx";
import { PageChatProvider } from "../page-chat.ts";
import { PageProvider, type Page } from "../page.ts";
import { CustomCardsProvider } from "./context.ts";
import { CustomView } from "./custom-view.tsx";
import { offerCsv, offerFilename } from "./offer.ts";

const component: CustomComponent = {
  id: "ring",
  type: "custom",
  title: "Order ring",
  source: "components/order-ring/index.tsx",
  dataset: "totals",
  sets: ["channel"],
  options: { target: 12 },
};
const app: App = {
  id: "sales",
  title: "Sales",
  inputs: {
    channel: { type: "select", options: ["Web", "Store"], default: "Web" },
    region: { type: "select", options: ["East"], default: "East" },
    note: { type: "select", options: ["A"], default: "A" },
  },
  datasets: {
    totals: {
      measures: ["orders.count"],
      filters: [{ member: "orders.region", operator: "equals", values: ["$region"] }],
    },
  },
  layout: [component],
};
const result: DatasetResult = {
  columns: [{ name: "orders.count", title: "Orders Count", shortTitle: "Count", type: "number" }],
  current: { dates: null, rows: [{ "orders.count": 9 }], truncated: false },
  comparison: null,
  note: null,
};
const LOADED: Load<DatasetResult> = { state: "loaded", value: result };

type Sent = Readonly<Record<string, unknown>>;

function draw(totals: Load<DatasetResult> = LOADED, canEdit = false) {
  const changes: [string, unknown][] = [];
  const asked: string[] = [];
  const drawn: boolean[] = [];
  const page: Page = {
    app,
    inputs: { region: null },
    api: fakeApi({
      bundleComponent: async () =>
        Promise.resolve({
          hash: "h1",
          frameUrl: "about:blank",
          options: { target: { type: "number", title: "Target", default: 10 } },
        }),
    }),
    slotMap: {},
    datasets: new Map([["totals", totals]]),
    weekStart: "monday",
    timezone: "America/New_York",
    canEdit,
  };
  const chat = {
    ask: ({ text }: { readonly text: string }) => asked.push(text),
    open: () => undefined,
    conversations: undefined,
  };
  const cards = {
    change: (name: string, value: unknown) => changes.push([name, value]),
    chart: { "--chart-1": "#123456" },
  };
  render(
    <PageChatProvider value={chat}>
      <PageProvider value={page}>
        <CustomCardsProvider value={cards}>
          <ReadyProvider value={(_id, isDrawn) => drawn.push(isDrawn)}>
            <CustomView component={component} />
          </ReadyProvider>
        </CustomCardsProvider>
      </PageProvider>
    </PageChatProvider>,
  );
  return { changes, asked, drawn };
}

/** The card's frame, with every message the page sends it and a way to speak for it. */
async function frame() {
  const element = await waitFor(() => screen.getByTitle<HTMLIFrameElement>("Order ring"));
  await act(async () => Promise.resolve());
  const sent: Sent[] = [];
  // happy-dom opens no page in a frame, so this stands in for its window.
  const target = { postMessage: (message: Sent) => sent.push(message) };
  Object.defineProperty(element, "contentWindow", { value: target });
  const say = (data: unknown, source: unknown = target): void => {
    act(() => {
      const event = new MessageEvent("message", { data, origin: "null" });
      Object.defineProperty(event, "source", { value: source });
      window.dispatchEvent(event);
    });
  };
  return { element, sent, say };
}

const last = (sent: readonly Sent[], type: string): Sent | undefined =>
  sent.findLast((message) => message["type"] === type);

/** Every card is on the screen. happy-dom lays nothing out, so its own observer never says so. */
class OnScreen implements Pick<IntersectionObserver, "observe" | "disconnect"> {
  readonly #seen: (entries: { readonly isIntersecting: boolean }[]) => void;
  constructor(seen: (entries: { readonly isIntersecting: boolean }[]) => void) {
    this.#seen = seen;
  }
  observe(): void {
    this.#seen([{ isIntersecting: true }]);
  }
  disconnect(): void {
    this.#seen([]);
  }
}

let active = false;
const observer = globalThis.IntersectionObserver;
beforeEach(() => {
  active = false;
  Object.defineProperty(globalThis, "IntersectionObserver", {
    configurable: true,
    writable: true,
    value: OnScreen,
  });
  Object.defineProperty(navigator, "userActivation", {
    configurable: true,
    value: {
      get isActive() {
        return active;
      },
    },
  });
});
afterEach(() => {
  cleanup();
  globalThis.IntersectionObserver = observer;
});

it("sends the frame its data, settings, and only the inputs it may read, once it asks", async () => {
  const { drawn } = draw();
  const { element, sent, say } = await frame();
  expect(element.getAttribute("sandbox")).toBe("allow-scripts");
  expect(sent).toEqual([]);
  say({ type: "dipper:hello" });
  expect(last(sent, "dipper:theme")).toMatchObject({
    dark: false,
    vars: { "--chart-1": "#123456" },
  });
  expect(last(sent, "dipper:props")).toEqual({
    type: "dipper:props",
    seq: 1,
    data: {
      columns: result.columns,
      rows: result.current.rows,
      dates: null,
      truncated: false,
      comparison: null,
      asOf: null,
    },
    datasets: {},
    inputs: { region: null, channel: "Web" },
    options: { target: 12 },
    colors: {},
  });
  expect(drawn).not.toContain(true);
  say({ type: "dipper:drawn", seq: 0, drawn: true });
  say({ type: "dipper:drawn", seq: 1, drawn: true }, window);
  expect(element.className).toContain("invisible");
  say({ type: "dipper:drawn", seq: 1, drawn: true });
  await waitFor(() => {
    expect(drawn).toContain(true);
  });
  expect(element.className).not.toContain("invisible");
});

it("changes a filter only when the card lists it, the value fits, and a person pressed", async () => {
  const { changes } = draw();
  const { element, sent, say } = await frame();
  say({ type: "dipper:hello" });
  const set = async (id: number, name: string, value: unknown) => {
    say({ type: "dipper:set-input", id, name, value });
    return waitFor(() => {
      const answer = last(sent, "dipper:answer");
      expect(answer?.["id"]).toBe(id);
      return answer?.["error"];
    });
  };
  element.tabIndex = 0;
  element.focus();
  expect(await set(1, "channel", "Store")).toContain("only after the person clicks or types");
  active = true;
  expect(await set(2, "region", "East")).toContain("doesn't list region under sets");
  expect(await set(3, "channel", "Moon")).toContain("Moon isn't one of Web, Store.");
  expect(changes).toEqual([]);
  expect(await set(4, "channel", "Store")).toBeUndefined();
  expect(changes).toEqual([["channel", "Store"]]);
});

async function menu(): Promise<string[]> {
  fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Order ring" }), {
    key: "Enter",
  });
  const opened = await screen.findByRole("menu");
  return [...opened.querySelectorAll("[role=menuitem]")].map(({ textContent }) => textContent);
}

it("offers the rows the code worked out, and ends the menu with a quiet line", async () => {
  draw();
  const { say } = await frame();
  const offer = { name: "Ring", columns: ["share"], rows: [{ share: 0.4 }] };
  say({ type: "dipper:offer", offer: { ...offer, rows: [{ share: { nested: 1 } }] } });
  say({ type: "dipper:offer", offer });
  expect(await menu()).toContain("Export what’s shown");
  expect(screen.getByRole("menu").textContent).toEndWith("Custom component");
});

it("shows an error on the card, which an editor can send to Dipper", async () => {
  const { asked, drawn } = draw(LOADED, true);
  const { element, say } = await frame();
  say({ type: "dipper:hello" });
  say({ type: "dipper:error", message: "x is undefined" });
  const failed = document.querySelector("[data-code-error]");
  expect(failed?.getAttribute("data-code-error")).toBe("x is undefined");
  expect(failed?.getAttribute("data-code-of")).toBe("ring");
  await waitFor(() => {
    expect(drawn).toContain(true);
  });
  fireEvent.click(screen.getByRole("button", { name: "Send to Dipper" }));
  expect(asked[0]).toContain("“Order ring” (ring) shows an error");
  expect(asked[0]).toContain("x is undefined");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(document.querySelector("[data-code-error]")).toBeNull();
  expect(screen.getByTitle("Order ring")).not.toBe(element);
});

it("gives a viewer the error and a retry alone", async () => {
  draw();
  const { say } = await frame();
  say({ type: "dipper:error", message: "x is undefined" });
  expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Send to Dipper" })).toBeNull();
});

it("shows Restricted for data the person can't see, and sends the frame nothing", async () => {
  draw({ state: "failed", message: "No.", code: "restricted" });
  const { sent, say } = await frame();
  say({ type: "dipper:hello" });
  expect(screen.getByText("Restricted")).toBeTruthy();
  expect(last(sent, "dipper:props")).toBeUndefined();
});

it("writes the offered rows as a CSV a spreadsheet can't run", () => {
  expect(offerFilename("../Ring: Q4 / é")).toBe("ring-q4-é.csv");
  expect(offerFilename("///")).toBe("shown.csv");
  expect(
    offerCsv({
      name: "Ring",
      columns: ["channel", { name: "share", title: "Share" }],
      rows: [{ channel: "=1+1", share: 0.4 }, { channel: "Web, retail" }],
    }),
  ).toBe('channel,Share\r\n\'=1+1,0.4\r\n"Web, retail",\r\n');
});

it("sets an option from the Edit menu, refuses one that doesn't fit, and puts back the default", async () => {
  const ops: AppOp[] = [];
  const page: Page = {
    app,
    inputs: {},
    api: fakeApi({
      bundleComponent: async () =>
        Promise.resolve({
          hash: "h1",
          frameUrl: "about:blank",
          options: {
            target: { type: "number", title: "Target", default: 10, max: 100 },
            shape: { type: "choice", title: "Shape", choices: ["ring", "bar"], default: "ring" },
            labels: { type: "on_off", title: "Labels", help: "Names on the ring." },
          },
        }),
    }),
    slotMap: {},
    datasets: new Map([["totals", LOADED]]),
    weekStart: "monday",
    timezone: "America/New_York",
  };
  render(
    <PageProvider value={page}>
      <ComponentForm
        component={component}
        shown="Order ring"
        edit={async (op) => {
          ops.push(op);
          return Promise.resolve();
        }}
      />
    </PageProvider>,
  );
  const target = await screen.findByLabelText<HTMLInputElement>("Target");
  expect(target.value).toBe("12");
  fireEvent.change(target, { target: { value: "500" } });
  fireEvent.blur(target);
  expect(screen.getByRole("alert").textContent).toContain("Target needs a number from");
  expect(ops).toEqual([]);
  fireEvent.click(screen.getByLabelText("Labels"));
  await waitFor(() => {
    expect(ops).toEqual([
      { op: "component.update", id: "ring", set: { options: { target: 12, labels: true } } },
    ]);
  });
  fireEvent.change(target, { target: { value: "" } });
  fireEvent.blur(target);
  await waitFor(() => {
    // The page still holds what the card had, since nothing here saves the first change.
    expect(ops[1]).toEqual({ op: "component.update", id: "ring", set: { options: null } });
  });
});
