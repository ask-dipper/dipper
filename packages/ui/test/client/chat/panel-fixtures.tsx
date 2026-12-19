// What the chat's tests share: the shell with an app open, over a fake chat API that a test plays
// the agent's events into.
import { act, fireEvent, render, screen, waitFor, type RenderResult } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, vi } from "bun:test";
import type { Session } from "../../../src/client/api.ts";
import { useReportOpenApp, type OpenApp } from "../../../src/client/data/open-app.ts";
import { fakeApi } from "../fake-api.ts";
import type { Route } from "../../../src/client/navigation/router.tsx";
import { Shell } from "../../../src/client/shell/shell.tsx";
import { typeIn } from "./ask-box-fixtures.ts";
import type { ChatApi, OutgoingMessage, Watcher } from "../../../src/client/chat/chat-api.ts";
import { usePageChat } from "../../../src/client/page-chat.ts";
import type { BarSelection, DriverNodeSelection, StreamEvent } from "@dipper/agent/browser";
import { DETAIL, fakeChatApi } from "./fake-chat-api.ts";

export const SAM: Session = {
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

export const apply = vi.fn();

/** An app's page, which reports itself to the chat like the real one. */
function AppPage({ open }: { readonly open: OpenApp }): ReactNode {
  useReportOpenApp(open);
  return (
    <main>
      Weekly sales
      <div data-app="weekly-sales">
        {(open.components ?? []).map(({ id, title }) => (
          <section key={id} data-component={id}>
            {title}
          </section>
        ))}
      </div>
      <Recents />
    </main>
  );
}

export const APRIL_BAR: BarSelection = {
  label: "Paid Search · Apr 2026",
  app: "weekly-sales",
  component: "by_week",
  metric: "orders.count",
  dataset: "orders_by_channel",
  dateMember: "orders.date",
  categories: [{ member: "orders.channel", value: "Paid Search" }],
  bucket: { member: "orders.date", granularity: "month", start: "2026-04-01" },
  dates: { match: "in", periods: [{ first: "2026-04-01", last: "2026-04-30" }] },
  inputs: { channel: ["Paid Search"] },
};

export const GROSS_SALES_NODE: DriverNodeSelection = {
  label: "Gross sales · Nov 1 – Nov 28, 2026",
  app: "weekly-sales",
  component: "rev_tree",
  nodeId: "gross_sales",
  nodePath: ["Net revenue", "Net sales", "Gross sales"],
  dataset: "gross_sales",
  metric: "sales.gross_sales",
  parent: { id: "net_sales", label: "Net sales", relation: "signed_sum", sign: "add" },
  dateMember: "sales.happened_at",
  dates: { match: "in", periods: [{ first: "2026-11-01", last: "2026-11-28" }] },
  comparisonDates: { match: "in", periods: [{ first: "2026-10-04", last: "2026-10-31" }] },
  inputs: { channel: ["Paid Search"] },
};

/** The person's conversations on the page, as Home lists them, and a question asked from it. */
function Recents(): ReactNode {
  const chat = usePageChat();
  return (
    <>
      {chat?.conversations?.map(({ id, title }) => (
        <button
          key={id}
          type="button"
          onClick={() => {
            chat.open(id);
          }}
        >
          Open {title}
        </button>
      ))}
      {chat?.failed === undefined ? null : (
        <button type="button" onClick={chat.failed.retry}>
          Load again: {chat.failed.message}
        </button>
      )}
      <button
        type="button"
        onClick={() => chat?.askAbout?.({ id: "by_week", title: "Revenue by week" })}
      >
        Ask about the chart
      </button>
      <button type="button" onClick={() => chat?.askAboutBar?.(APRIL_BAR)}>
        Ask about this value
      </button>
      <button type="button" onClick={() => chat?.askAboutNode?.(GROSS_SALES_NODE)}>
        Ask about this node
      </button>
      <button type="button" onClick={() => chat?.ask({ text: "Returns this week?" })}>
        Ask from the page
      </button>
      <button type="button" onClick={() => chat?.ask({ text: "/set-up-dipper" })}>
        Set up Dipper from the page
      </button>
    </>
  );
}

const OPEN: OpenApp = {
  app: { id: "weekly-sales", title: "Weekly sales" },
  inputs: { channel: "Online store" },
  components: [{ id: "by_week", title: "Revenue by week" }],
  apply,
};

/** The same app with a second chart. */
export const TWO_CHARTS: OpenApp = {
  ...OPEN,
  components: [
    { id: "by_week", title: "Revenue by week" },
    { id: "by_channel", title: "Revenue by channel" },
  ],
};

const RETURNS: OpenApp = {
  ...OPEN,
  app: { id: "returns", title: "Returns" },
  components: [{ id: "by_reason", title: "Returns by reason" }],
};

const routes = (open: OpenApp): readonly Route[] => [
  { path: "/", page: () => <AppPage open={open} />, current: "home" },
  { path: "/apps/returns", page: () => <AppPage open={RETURNS} /> },
  // Pages with no app open: one that shows none of the data, and the Data page.
  { path: "/apps", page: () => <main>Apps</main> },
  { path: "/data", page: () => <main>Data</main> },
];

export interface FakeChat {
  readonly api: ChatApi;
  readonly sent: OutgoingMessage[];
  /** Opens the stream the panel watches, as the server does once it is subscribed. */
  open(): void;
  /** Plays one of the agent's events into the stream. */
  play(event: StreamEvent): void;
  /** Drops the stream, closed for good when the server refused it. */
  drop(closed: boolean): void;
}

export function fakeChat(available = true, calls: Partial<ChatApi> = {}): FakeChat {
  const watchers: Watcher[] = [];
  const sent: OutgoingMessage[] = [];
  const detail = { ...DETAIL };
  const api = fakeChatApi({
    available: vi.fn(async () => Promise.resolve(available)),
    list: vi.fn(async () => Promise.resolve([])),
    create: vi.fn(async () => Promise.resolve(DETAIL)),
    get: vi.fn(async () => Promise.resolve(detail)),
    remove: vi.fn(async () => Promise.resolve()),
    send: vi.fn(async (_id: string, message: OutgoingMessage) => {
      sent.push(message);
      return Promise.resolve();
    }),
    answer: vi.fn(async () => Promise.resolve()),
    abort: vi.fn(async () => Promise.resolve()),
    withdraw: vi.fn(async () => Promise.resolve()),
    read: vi.fn(async () => Promise.resolve()),
    watch: vi.fn((_id: string, watcher: Watcher) => {
      watchers.push(watcher);
      return () => undefined;
    }),
    ...calls,
  });
  return {
    api,
    sent,
    open: () => {
      act(() => {
        watchers.at(-1)?.onOpen();
      });
    },
    play: (event) => {
      act(() => {
        watchers.at(-1)?.onEvent(event);
      });
    },
    drop: (closed) => {
      act(() => {
        watchers.at(-1)?.onDrop(closed);
      });
    },
  };
}

export function show(chat: FakeChat, open: OpenApp = OPEN, session = SAM): RenderResult {
  window.history.replaceState(null, "", "/");
  return render(
    <Shell session={session} api={fakeApi({})} routes={routes(open)} chat={chat.api} />,
  );
}

/** Opens the panel with ⌘J and sends a question. */
export async function ask(
  chat: FakeChat,
  text: string,
  open?: OpenApp,
  session?: Session,
): Promise<void> {
  show(chat, open, session);
  const button = await screen.findByRole("button", { name: "Ask" });
  expect(button.getAttribute("aria-pressed")).toBe("false");
  fireEvent.keyDown(window, { key: "j", metaKey: true });
  const box = screen.getByRole("textbox", { name: "Ask a question…" });
  typeIn(box, text);
  fireEvent.keyDown(box, { key: "Enter" });
  await waitFor(() => {
    expect(chat.api.watch).toHaveBeenCalledWith("c1", expect.anything());
  });
}
