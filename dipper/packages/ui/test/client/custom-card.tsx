// A custom component's card on a page, for tests. The frame itself runs only in a real browser, so
// a test speaks for it.
import { expect } from "bun:test";
import type { App, CustomComponent, DatasetResult } from "@dipper/core/browser";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { useMemo, type ReactNode } from "react";
import type { Api, AppApi } from "../../src/client/api.ts";
import { CustomCardsProvider } from "../../src/client/components/kinds/custom/context.ts";
import { CustomView } from "../../src/client/components/kinds/custom/custom-view.tsx";
import type { Load } from "../../src/client/data/load.ts";
import { ReadyProvider } from "../../src/client/data/ready.tsx";
import { useInputs, type ChangeInput } from "../../src/client/data/use-inputs.ts";
import { PageChatProvider, type Message } from "../../src/client/page-chat.ts";
import { PageProvider, type Page } from "../../src/client/page.ts";
import { fakeApi } from "./fake-api.ts";

export const component: CustomComponent = {
  id: "ring",
  type: "custom",
  title: "Order ring",
  source: "components/order-ring/index.tsx",
  dataset: "totals",
  sets: ["channel"],
  options: { target: 12 },
};
export const app: App = {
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
export const result: DatasetResult = {
  columns: [{ name: "orders.count", title: "Orders Count", shortTitle: "Count", type: "number" }],
  current: { dates: null, rows: [{ "orders.count": 9 }], truncated: false },
  comparison: null,
  note: null,
};
export const LOADED: Load<DatasetResult> = { state: "loaded", value: result };

type Sent = Readonly<Record<string, unknown>>;

interface Drawn {
  readonly chart?: Readonly<Record<string, string>>;
  readonly totals?: Load<DatasetResult>;
  readonly goals?: Load<DatasetResult>;
  readonly canEdit?: boolean;
  readonly draft?: boolean;
  readonly card?: CustomComponent;
  readonly bundleComponent?: AppApi["bundleComponent"];
  /** What answers the code's own calls. Each of the others fails. */
  readonly calls?: Partial<Api>;
}

const bundled: NonNullable<AppApi["bundleComponent"]> = async () =>
  Promise.resolve({
    hash: "h1",
    frameUrl: "about:blank",
    options: { target: { type: "number", title: "Target", default: 10 } },
  });

/** Draws the card on a page whose inputs are in the URL. `show` changes what the page holds. */
export function draw(first: Drawn = {}): {
  readonly changes: unknown[][];
  readonly asked: Message[];
  readonly drawn: boolean[];
  readonly show: (next: Drawn) => void;
} {
  const changes: unknown[][] = [];
  const asked: Message[] = [];
  const drawn: boolean[] = [];
  const api = fakeApi({ bundleComponent: first.bundleComponent ?? bundled, ...first.calls });
  const chat = {
    ask: (message: Message) => asked.push(message),
    open: () => undefined,
    conversations: undefined,
  };
  const report = (_id: string, isDrawn: boolean) => drawn.push(isDrawn);
  const palette = { "--chart-1": "#123456" };
  function Card(props: Drawn): ReactNode {
    const { totals = LOADED, goals, canEdit = false, card = component } = props;
    const { inputs, change } = useInputs(app, "monday");
    const datasets = useMemo(
      () => new Map([["totals", totals], ...(goals ? [["goals", goals] as const] : [])]),
      [totals, goals],
    );
    const page: Page = {
      app,
      inputs,
      api,
      slotMap: {},
      datasets,
      weekStart: "monday",
      timezone: "America/New_York",
      canEdit,
      changed: props.draft === true ? new Set([card.id]) : undefined,
    };
    const cards = {
      change: (...said: Parameters<ChangeInput>) => {
        changes.push(said);
        change(...said);
      },
      chart: props.chart ?? palette,
    };
    return (
      <PageChatProvider value={chat}>
        <PageProvider value={page}>
          <CustomCardsProvider value={cards}>
            <ReadyProvider value={report}>
              <CustomView component={card} />
            </ReadyProvider>
          </CustomCardsProvider>
        </PageProvider>
      </PageChatProvider>
    );
  }
  const { rerender } = render(<Card {...first} />);
  const show = (next: Drawn): void => {
    rerender(<Card {...first} {...next} />);
  };
  return { changes, asked, drawn, show };
}

export interface FakeFrame {
  readonly element: HTMLIFrameElement;
  /** Every message the page has sent it. */
  readonly sent: Sent[];
  /** Speaks for it. */
  readonly say: (data: unknown, source?: unknown) => void;
}

export async function frame(): Promise<FakeFrame> {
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

export const last = (sent: readonly Sent[], type: string): Sent | undefined =>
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
/** Whether the browser says a person has just pressed or typed. */
export function setActive(next: boolean): void {
  active = next;
}

/** Run before each test that draws a card, on a page where the region is cleared. */
export function openPage(): void {
  active = false;
  window.history.replaceState(null, "", "/?region=");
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
}

const observer = globalThis.IntersectionObserver;
export function closePage(): void {
  cleanup();
  globalThis.IntersectionObserver = observer;
}

/** Asks for a filter change as the frame does, and returns the page's refusal, if any. */
export function asker({
  sent,
  say,
}: Pick<FakeFrame, "sent" | "say">): (name: string, value: unknown) => Promise<unknown> {
  let id = 0;
  return async (name: string, value: unknown): Promise<unknown> => {
    id += 1;
    say({ type: "dipper:set-input", id, name, value });
    return waitFor(() => {
      const answer = last(sent, "dipper:answer");
      expect(answer?.["id"]).toBe(id);
      return answer?.["error"];
    });
  };
}
