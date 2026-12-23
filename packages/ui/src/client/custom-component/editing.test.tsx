// Turning editing on and off, and a custom card's settings, leave every card on the page as it is
// (concept/custom-components.md#editing-and-publishing).
import { afterEach, beforeEach, expect, it } from "bun:test";
import type { App, AppOp, CustomComponent, DatasetResult } from "@dipper/core/browser";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { fakeApi } from "../../../test/client/fake-api.ts";
import type { ComponentBundle } from "../api.ts";
import type { SendOp } from "../data/app-edit.ts";
import { CoverageProvider, useCoverage, type Mapping } from "../inputs/coverage.tsx";
import { CardMapping } from "../inputs/card-mapping.tsx";
import { drawKey } from "../layout/edit/draw-key.ts";
import { Layout } from "../layout/layout.tsx";
import { PageProvider, type Page } from "../page.ts";
import { ComponentSettings } from "./settings.tsx";
import { useNear } from "./use-near.ts";

const RING: CustomComponent = {
  id: "ring",
  type: "custom",
  title: "Order ring",
  at: { x: 0, y: 0, w: 6, h: 10 },
  source: "components/order-ring/index.tsx",
  dataset: "totals",
  options: { target: 12, dropped: true },
};
const APP: App = {
  id: "sales",
  title: "Sales",
  datasets: { totals: { measures: ["orders.count"] } },
  layout: [
    RING,
    {
      id: "count",
      type: "kpi",
      title: "Orders",
      at: { x: 6, y: 0, w: 6, h: 10 },
      dataset: "totals",
      field: "orders.count",
    },
  ],
};
const RESULT: DatasetResult = {
  columns: [{ name: "orders.count", title: "Orders Count", shortTitle: "Count", type: "number" }],
  current: { dates: null, rows: [{ "orders.count": 9 }], truncated: false },
  comparison: null,
  note: null,
};
const BUNDLE: ComponentBundle = {
  hash: "h1",
  frameUrl: "about:blank",
  options: {
    target: { type: "number", title: "Target", default: 10 },
    size: { type: "field", title: "Size by" },
  },
};
const PAGE: Page = {
  app: APP,
  inputs: {},
  api: fakeApi({ bundleComponent: async () => Promise.resolve(BUNDLE) }),
  slotMap: {},
  datasets: new Map([["totals", { state: "loaded", value: RESULT }]]),
  weekStart: "monday",
  timezone: "America/New_York",
};

/** Watches a box and says it is near when a test does. */
let watched: { readonly box: Element; readonly seen: () => void }[] = [];
class Watcher implements Pick<IntersectionObserver, "observe" | "disconnect"> {
  readonly #seen: () => void;
  constructor(seen: (entries: { readonly isIntersecting: boolean }[]) => void) {
    this.#seen = () => {
      seen([{ isIntersecting: true }]);
    };
  }
  observe(box: Element): void {
    watched.push({ box, seen: this.#seen });
  }
  disconnect(): void {
    watched = watched.filter(({ seen }) => seen !== this.#seen);
  }
}
const reach = (): void => {
  act(() => {
    for (const { box, seen } of watched) {
      if (box.isConnected) {
        seen();
      }
    }
  });
};

const observer = globalThis.IntersectionObserver;
beforeEach(() => {
  watched = [];
  Object.defineProperty(globalThis, "IntersectionObserver", {
    configurable: true,
    writable: true,
    value: Watcher,
  });
});
afterEach(() => {
  globalThis.IntersectionObserver = observer;
});

const nothing: SendOp = async () => Promise.resolve();

it("keeps every card and frame when Edit and Done are pressed", async () => {
  const page = (editing: boolean): ReactNode => (
    <PageProvider value={PAGE}>
      <Layout layout={APP.layout} edit={editing ? nothing : undefined} />
    </PageProvider>
  );
  const { rerender } = render(page(false));
  await waitFor(() => {
    expect(watched).toHaveLength(1);
  });
  reach();
  const frame = await waitFor(() => screen.getByTitle("Order ring"));
  const cards = [...document.querySelectorAll("[data-component]")];
  expect(cards).toHaveLength(2);
  rerender(page(true));
  expect(screen.getAllByRole("button", { name: /^Edit / })).toHaveLength(2);
  expect([...document.querySelectorAll("[data-component]")]).toEqual(cards);
  expect(frame.isConnected).toBe(true);
  rerender(page(false));
  expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull();
  expect(cards.every((card) => card.isConnected)).toBe(true);
  expect(frame.isConnected).toBe(true);
});

it("keeps a card's body while its filter connections are chosen", () => {
  const mapping: Mapping = {
    name: "channel",
    targets: [
      {
        card: "ring",
        source: "Totals",
        field: null,
        fields: [],
        input: "channel",
        connected: false,
      },
    ],
    editable: true,
    change: () => undefined,
    finish: () => undefined,
  };
  function Toggle(): ReactNode {
    const coverage = useCoverage();
    return (
      <button
        type="button"
        onClick={() => {
          coverage?.map(coverage.mapping === undefined ? mapping : undefined);
        }}
      >
        Connections
      </button>
    );
  }
  render(
    <CoverageProvider app={APP} enabled>
      <Toggle />
      <CardMapping id="ring" title="Order ring">
        <p>Body</p>
      </CardMapping>
    </CoverageProvider>,
  );
  const toggle = screen.getByRole("button", { name: "Connections" });
  const body = screen.getByText("Body");
  expect(body.closest("[inert]")).toBeNull();
  fireEvent.click(toggle);
  expect(screen.getByText("No compatible field on this source.")).toBeTruthy();
  expect(body.closest("[inert]")).not.toBeNull();
  fireEvent.click(toggle);
  expect(body.isConnected).toBe(true);
  expect(body.closest("[inert]")).toBeNull();
});

function Near(): ReactNode {
  const [place, setPlace] = useState(0);
  const [box, near] = useNear(false);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setPlace(place + 1);
        }}
      >
        Move
      </button>
      <div key={place} ref={box}>
        {near ? "near" : "far"}
      </div>
    </>
  );
}

it("follows a card that is put elsewhere on the page before it is reached", () => {
  render(<Near />);
  fireEvent.click(screen.getByRole("button", { name: "Move" }));
  expect(screen.getByText("far")).toBeTruthy();
  reach();
  expect(screen.getByText("near")).toBeTruthy();
});

it("draws the page again for new code, but not for a setting", () => {
  const withRing = (ring: CustomComponent): App => ({ ...APP, layout: [ring] });
  const before = drawKey(withRing(RING));
  expect(drawKey(withRing({ ...RING, options: { target: 77 } }))).toBe(before);
  expect(drawKey(withRing({ ...RING, dataset: "other" }))).not.toBe(before);
});

it("keeps the frame and the box being typed in when a published app's first edit starts a draft", async () => {
  // The draft's code is asked for again, and is the same code at another address.
  const drafted = fakeApi({
    bundleComponent: async () => Promise.resolve({ ...BUNDLE, frameUrl: "about:blank?draft=1" }),
  });
  const page = (api: Page["api"]): ReactNode => (
    <PageProvider value={{ ...PAGE, api }}>
      <Layout layout={APP.layout} edit={nothing} />
      <ComponentSettings component={RING} result={RESULT} edit={nothing} />
    </PageProvider>
  );
  const { rerender } = render(page(PAGE.api));
  const target = await screen.findByLabelText("Target");
  target.focus();
  reach();
  const frame = await waitFor(() => screen.getByTitle("Order ring"));
  rerender(page(drafted));
  expect(document.activeElement).toBe(target);
  await act(async () => Promise.resolve());
  expect(document.activeElement).toBe(target);
  expect(frame.isConnected).toBe(true);
  expect(frame.getAttribute("src")).toBe("about:blank");
});

async function settings(options: NonNullable<CustomComponent["options"]>) {
  const ops: AppOp[] = [];
  render(
    <PageProvider value={PAGE}>
      <ComponentSettings
        component={{ ...RING, options }}
        result={RESULT}
        edit={async (op) => {
          ops.push(op);
          return Promise.resolve();
        }}
      />
    </PageProvider>,
  );
  const target = await screen.findByLabelText<HTMLInputElement>("Target");
  const type = (text: string): void => {
    fireEvent.change(target, { target: { value: text } });
    fireEvent.blur(target);
  };
  return { ops, type };
}
const saved = (options: NonNullable<CustomComponent["options"]>): AppOp[] => [
  { op: "component.update", id: "ring", set: { options } },
];

it("drops settings the code no longer declares at the next save", async () => {
  const { ops, type } = await settings({ target: 12, dropped: true });
  type("20");
  expect(ops).toEqual(saved({ target: 20 }));
});

it("reads commas only where they group thousands", async () => {
  const { ops, type } = await settings({ target: 12 });
  for (const text of ["1,5", "1,50,000", "12,"]) {
    type(text);
    expect(screen.getByRole("alert").textContent).toBe("Target needs a number.");
  }
  expect(ops).toEqual([]);
  type("-1,250,000.5");
  expect(ops).toEqual(saved({ target: -1_250_000.5 }));
});

it("clears a chosen field", async () => {
  const { ops } = await settings({ target: 12, size: "orders.count" });
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Size by" }), { key: "Enter" });
  fireEvent.keyDown(await screen.findByRole("option", { name: "None" }), { key: "Enter" });
  expect(ops).toEqual(saved({ target: 12 }));
});
