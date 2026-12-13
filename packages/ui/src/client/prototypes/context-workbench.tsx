// Storybook: can someone follow a number to its source without leaving the app?
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  Database,
  MessageCircle,
  Plus,
  Repeat,
  X,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "../../vendor/shadcn/button.tsx";
import { THEME } from "../../../test/client/fake-api.ts";
import { AppView } from "../app-view/app-view.tsx";
import { Segmented } from "../components/segmented.tsx";
import { PageChatProvider } from "../page-chat.ts";
import { entry, type Role } from "./marketplace-catalog.ts";
import { dataFor, makeDraft } from "./marketplace-draft.tsx";
import { openContext } from "./context-library.tsx";
import { stateOf, type Notebook } from "./context-sample.ts";
import {
  daily,
  dependencies,
  net,
  sourceFor,
  sourceIcons,
  tradingApp,
  tradingSources,
  trend,
  type TradingSource,
} from "./context-trading.ts";
import { Citation, ContextChat } from "./context-conversation.tsx";

const template = entry("sales");
const draft = makeDraft(template, "Previous week");
const { datasets, api } = dataFor(template, draft.setting);
const app = {
  id: "trading",
  title: tradingApp.title,
  datasets,
  // Keep the question's chart above the fold even when the dock stacks the KPI tiles.
  layout: draft.cards
    .filter((card) => card.id !== "notes")
    .map((card) => {
      if (!card.at) {
        return card;
      }
      if (card.type === "line") {
        return { ...card, at: { ...card.at, y: 0 } };
      }
      if (card.type === "kpi") {
        return { ...card, at: { ...card.at, y: 19 } };
      }
      return card;
    })
    .sort((a, b) => (a.at?.y ?? 0) - (b.at?.y ?? 0)),
};
const sub = "text-xs leading-5 text-fg-2";

// Only this story adds entry points to the published tile headers.
function CardActions({
  root,
  inspect,
}: {
  root: Element;
  inspect: (source: TradingSource) => void;
}) {
  return [
    { id: "daily", source: daily },
    { id: "metric_0", source: net },
  ].map(({ id, source }) => {
    const host = root.querySelector(`[data-component="${id}"] header [data-no-drag]`);
    if (!host) {
      return null;
    }
    return createPortal(
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={`Context for ${source.title}`}
        title={`Context for ${source.title}`}
        onClick={() => {
          inspect(source);
        }}
      >
        <BookOpen />
      </Button>,
      host,
      source.id,
    );
  });
}
interface Props {
  book: Notebook;
  save: (next: Notebook) => void;
  role: Role;
  section: string;
}
function Inspector({
  source,
  book,
  save,
  role,
  inspect,
  ask,
}: { source: TradingSource; inspect: (source: TradingSource) => void; ask: () => void } & Omit<
  Props,
  "section"
>) {
  const Icon = sourceIcons[source.kind] ?? Database;
  const feeds = tradingSources.filter(
    (item) => dependencies[source.id]?.includes(item.id) === true,
  );
  const readers = tradingSources.filter(
    (item) => dependencies[item.id]?.includes(source.id) === true,
  );
  const notes = book.notes.filter(
    (note) =>
      note.suggested !== true && (note.home === source.id || note.links.includes(source.id)),
  );
  // The chart surfaces a metric decision and connector caveat as related evidence, not owned notes.
  const related = book.notes.filter(
    (note) =>
      note.suggested !== true &&
      !notes.includes(note) &&
      ((note.id === "refunds" && [daily.id, trend.id, net.id, "brief"].includes(source.id)) ||
        (note.id === "refund-policy" && source.id === trend.id)),
  );
  function rows(items: TradingSource[], heading: string) {
    if (!items.length) {
      return null;
    }
    return (
      <section>
        <h3 className="mb-1 font-semibold">{heading}</h3>
        {items.map((item) => {
          const Symbol = sourceIcons[item.kind] ?? Database;
          return (
            <button
              key={item.id}
              type="button"
              className="flex w-full items-center gap-2 rounded-md py-2 text-left hover:bg-hover"
              onClick={() => {
                inspect(item);
              }}
            >
              <Symbol className="size-4 shrink-0 text-fg-2" />
              <span className="flex-1">{item.title}</span>
              <span className={sub}>{item.kind}</span>
              <ChevronRight className="size-4 text-fg-2" />
            </button>
          );
        })}
      </section>
    );
  }
  return (
    <div className="grid gap-5 p-5">
      <div>
        <div className="mb-1 flex items-center gap-2 text-xs font-medium text-fg-2">
          <Icon className="size-4" />
          {source.kind} · {source.by}
        </div>
        <h2 className="text-xl font-semibold tracking-tight">{source.title}</h2>
        <p className="mt-2 leading-6">{source.description}</p>
        {source.id === "brief" && (
          <p className="mt-2 text-fg-2">Monday at 9 am · New York time · Sample schedule</p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" onClick={ask}>
            <MessageCircle />
            Ask about this
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              openContext(source.id, "new");
            }}
          >
            <Plus />
            Add note
          </Button>
        </div>
      </div>
      <section className="grid gap-2 border-t border-border pt-4">
        <h3 className="font-semibold">Notes and assumptions</h3>
        {[...notes, ...related].map((note) => (
          <Citation key={note.id} note={note} book={book} role={role} save={save} />
        ))}
        {!notes.length && !related.length && <p className={sub}>No notes here yet.</p>}
      </section>
      {rows(feeds, "Depends on")}
      {rows(readers, "Used by")}
      <button
        type="button"
        className="flex items-center justify-between gap-2 border-t border-border pt-4 text-left font-medium text-info hover:underline"
        onClick={() => {
          openContext(source.id);
        }}
      >
        Open in Context
        <ChevronRight className="size-4" />
      </button>
    </div>
  );
}

export function TradingPreview({ book, save, role, section }: Props): ReactNode {
  const [source, choose] = useState(sourceFor(section) ?? daily);
  const [tab, switchTab] = useState(section === "chat" ? "chat" : "context");
  const [visible, show] = useState(true);
  const [root, mount] = useState<HTMLDivElement | null>(null);
  const [trail, remember] = useState<TradingSource[]>([]);
  function inspect(next: TradingSource) {
    if (source.id !== next.id) {
      remember((previous) => [...previous, source]);
    }
    choose(next);
    switchTab("context");
    show(true);
  }
  function ask(next: TradingSource) {
    if (source.id !== next.id) {
      remember([]);
    }
    choose(next);
    switchTab("chat");
    show(true);
  }
  const stale = book.notes.some((note) => note.id === "refunds" && stateOf(note, book) === "Stale");
  return (
    <main className="flex min-h-[calc(100dvh-var(--chrome))] items-start">
      <div ref={mount} className={visible ? "min-w-0 flex-1 max-lg:invisible" : "min-w-0 flex-1"}>
        <PageChatProvider
          value={{
            conversations: [],
            ask: () => {
              ask(source);
            },
            open: () => {
              ask(source);
            },
            askAbout: (card) => {
              ask(card.id === "daily" ? daily : card.id === "metric_0" ? net : tradingApp);
            },
          }}
        >
          <AppView
            app={app}
            theme={THEME}
            api={api}
            timezone="America/New_York"
            weekStart="monday"
            onInputsChange={() => undefined}
            heading={
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-[28px] leading-none font-bold tracking-tight">
                  Weekly trading
                </h1>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      inspect(tradingApp);
                    }}
                  >
                    <BookOpen />
                    App context
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      ask(tradingApp);
                    }}
                  >
                    <MessageCircle />
                    Ask Dipper
                  </Button>
                </div>
              </div>
            }
            headingDescription="Oct 26 – Nov 1, 2026 · Compared with the previous week · Sample data"
          />
          {root && <CardActions root={root} inspect={inspect} />}
        </PageChatProvider>
        <div className="flex flex-wrap gap-2 px-6 pb-5">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              inspect(trend);
            }}
          >
            <Database />
            Revenue by day
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              inspect(entry("brief"));
            }}
          >
            <Repeat />
            Monday trading report
          </Button>
          {stale && (
            <Button
              variant="ghost"
              size="sm"
              className="text-warning"
              onClick={() => {
                inspect(entry("shopify"));
              }}
            >
              Refund note needs review
            </Button>
          )}
        </div>
      </div>
      <aside
        hidden={!visible}
        aria-label="Trading assistant"
        className="sticky top-(--chrome) z-20 h-[calc(100dvh-var(--chrome))] w-[410px] shrink-0 flex-col border-l border-border bg-card shadow-panel flex max-lg:fixed max-lg:overscroll-contain max-lg:inset-x-0 max-lg:w-full"
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.defaultPrevented) {
            show(false);
          }
        }}
      >
        <div className="flex shrink-0 items-center justify-between gap-1 border-b border-border p-3">
          <Segmented
            look="view"
            label="Assistant view"
            value={tab}
            choices={[
              { label: "Context", value: "context" },
              { label: "Ask Dipper", value: "chat" },
            ]}
            onChange={switchTab}
          />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close assistant"
            onClick={() => {
              show(false);
            }}
          >
            <X />
          </Button>
        </div>
        {tab === "context" && (
          <div key={source.id} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-5">
            {trail.length > 0 && (
              <Button
                className="mt-3 ml-3"
                variant="ghost"
                size="sm"
                onClick={() => {
                  choose(trail.at(-1) ?? daily);
                  remember(trail.slice(0, -1));
                }}
              >
                <ArrowLeft />
                {trail.at(-1)?.title}
              </Button>
            )}
            <Inspector
              source={source}
              book={book}
              role={role}
              save={save}
              inspect={inspect}
              ask={() => {
                ask(source);
              }}
            />
          </div>
        )}
        <ContextChat
          source={source}
          book={book}
          save={save}
          role={role}
          inspect={inspect}
          choose={choose}
          active={visible && tab === "chat"}
          initial={section === "chat"}
        />
      </aside>
    </main>
  );
}
