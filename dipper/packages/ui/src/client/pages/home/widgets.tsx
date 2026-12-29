import type { HomeTile } from "@dipper/core/browser";
import type { ConversationSummary } from "@dipper/agent/browser";
import { HourglassIcon, PlusIcon } from "lucide-react";
import { lazy, Suspense, useMemo, useState, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { AskBox } from "../../chat/ask-box-lazy.tsx";
import { ChatCatalogProvider, placesOf, useChatCatalog } from "../../chat/chat-catalog.ts";
import { listOf, useLoad } from "../../data/load.ts";
import type { PageChat } from "../../page-chat.ts";
import { sinceText } from "../../data/when.ts";
import { Loaded } from "../../states/loaded.tsx";
import { LoadingLine } from "../../states/skeleton.tsx";
import { newId, titleOf, useDesk } from "./desk.ts";
import { useDrag } from "./drag.ts";
import { NumberWidget, Freshness } from "./home-metrics.tsx";
import { GettingStarted } from "./getting-started.tsx";
import { InProgressWidget } from "./work.tsx";
import { AppIcon } from "./icons.tsx";
import { TextArea } from "../../components/text-area.tsx";

const AppWidget = lazy(async () => import("./app-widget.tsx"));

function Ask(): ReactNode {
  const { apps, hubs, chat } = useDesk();
  const catalog = useChatCatalog();
  const value = useMemo(
    () => ({ ...catalog, places: { ...catalog.places, ...placesOf(listOf(apps), listOf(hubs)) } }),
    [catalog, apps, hubs],
  );
  return chat ? (
    <ChatCatalogProvider value={value}>
      <div data-interactive="" className="my-auto max-h-full min-h-0 cursor-auto overflow-y-auto">
        <AskBox floatMenus placeholder="Ask Dipper anything…" onSend={chat.ask} />
      </div>
    </ChatCatalogProvider>
  ) : null;
}

/** Reads a conversation while the person points at it, so it opens at once. */
function readsAhead(chat: PageChat | undefined, id: string) {
  const read = () => {
    chat?.readAhead?.(id);
  };
  return { onPointerEnter: read, onFocus: read };
}

/** A conversation's name, its marks, and when it was last active. */
function TitleLine({ row }: { readonly row: ConversationSummary }): ReactNode {
  const { calendar, now, desktop } = useDesk();
  const { title, updatedAt, waiting, unread } = row;
  return (
    <span className="flex w-full items-center gap-2">
      <span title={title} className={cn("truncate", unread && "font-semibold")}>
        {title}
      </span>
      {unread ? (
        <span className="size-2 shrink-0 rounded-full bg-brand">
          <span className="sr-only">Unread</span>
        </span>
      ) : null}
      {waiting ? (
        <span className="text-fg-2" title="Still running">
          <HourglassIcon aria-hidden="true" className="size-3.5" />
          <span className="sr-only">Still running</span>
        </span>
      ) : null}
      {calendar.state === "loaded" ? (
        <time
          className={cn(
            "ml-auto shrink-0 pl-2 text-caption text-fg-3 tabular-nums transition-opacity",
            // The button takes the time's place, so the title never moves.
            desktop.canSave &&
              "[@media(hover:hover)]:group-has-focus-visible/row:opacity-0 [@media(hover:hover)]:group-hover/row:opacity-0",
          )}
          dateTime={updatedAt}
        >
          {sinceText(updatedAt, now, calendar.value.timezone)}
        </time>
      ) : null}
    </span>
  );
}

function Conversation({ row }: { readonly row: ConversationSummary }): ReactNode {
  const { chat, desktop, edit, narrow } = useDesk();
  const { begin } = useDrag();
  const { id, title, unread, preview } = row;
  const copy = () => ({ id: newId(), kind: "chat" as const, target: id });
  return (
    // A line above each row but the first, as wide as the text. The lines touching a row's highlight hide.
    <li className="group/row relative rounded-chip transition-colors before:pointer-events-none before:absolute before:inset-x-2 before:top-0 before:h-px before:bg-line-faint before:transition-opacity first:before:hidden hover:bg-hover hover:before:opacity-0 [li:hover+&]:before:opacity-0">
      <button
        type="button"
        className={cn(
          "-outline-offset-3 flex w-full min-w-0 flex-col gap-0.5 rounded-chip px-2 py-1.5 text-left text-label leading-5",
          !narrow && "touch-pan-y",
          // A touch screen always shows the button, so the time makes room for it.
          desktop.canSave && "[@media(hover:none)]:pr-9",
        )}
        {...readsAhead(chat, id)}
        onClick={() => {
          chat?.open(id);
        }}
        onPointerDown={(event) => {
          begin(event, copy(), "new");
        }}
      >
        <TitleLine row={row} />
        {unread && preview !== undefined ? (
          <span className="w-full truncate text-fg-2">{preview}</span>
        ) : null}
      </button>
      {desktop.canSave ? (
        <button
          type="button"
          aria-label={`Keep ${title} on Home`}
          title="Keep on Home"
          className="absolute top-1 right-1 flex size-6 items-center justify-center rounded-chip text-fg-3 transition-opacity group-has-focus-visible/row:opacity-100 group-hover/row:opacity-100 hover:bg-selected hover:text-foreground [@media(hover:hover)]:opacity-0"
          onClick={() => {
            edit({ op: "add", item: copy() });
          }}
        >
          <PlusIcon className="size-4" aria-hidden="true" />
        </button>
      ) : null}
    </li>
  );
}

function ConversationList(): ReactNode {
  const { chat } = useDesk();
  if (chat?.conversations === undefined) {
    return chat?.failed ? (
      <button type="button" onClick={chat.failed.retry} className="text-left text-label text-fg-2">
        {chat.failed.message} Try again
      </button>
    ) : (
      <LoadingLine />
    );
  }
  const rows = chat.conversations
    .filter((each) => each.title.trim() !== "")
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (!rows.length) {
    return <p className="my-auto text-label text-fg-2">Questions you ask Dipper show up here.</p>;
  }
  return (
    // Rows reach past the text on both sides, and scroll to the card's edge.
    <ul className="-mx-2 -mb-3.5 min-h-0 flex-1 overflow-y-auto overscroll-y-contain pb-3.5">
      {rows.slice(0, 20).map((row) => (
        <Conversation key={row.id} row={row} />
      ))}
    </ul>
  );
}

function Conversations(): ReactNode {
  const { chat } = useDesk();
  return (
    <>
      <button
        type="button"
        className="self-start text-label font-semibold text-foreground hover:underline"
        onClick={() => {
          chat?.ask({ text: "" });
        }}
      >
        Conversations
      </button>
      <ConversationList />
    </>
  );
}

function Recents(): ReactNode {
  const desk = useDesk();
  const { api, recentTick } = desk;
  const reads = useLoad(api.homeRecent, { again: recentTick });
  const { begin } = useDrag();
  return (
    <>
      <h2 className="shrink-0 text-label font-semibold text-foreground">Recent apps</h2>
      <Loaded load={reads} tile={{ skeleton: <LoadingLine />, compact: true }}>
        {(rows) =>
          rows.length ? (
            <div className="desk-recent grid min-h-0 flex-1 snap-y auto-rows-max grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] content-start gap-x-1 gap-y-2 overflow-y-auto">
              {rows.slice(0, 12).map(({ id, kind }) => {
                const target = { target: id, kind: kind ?? "app" } as const;
                const name = titleOf(desk, target);
                return (
                  <button
                    type="button"
                    className={cn(
                      "flex min-w-0 snap-start flex-col items-center gap-0.5 rounded-control px-0.5 py-1 hover:bg-hover -outline-offset-3",
                      !desk.narrow && "touch-pan-y",
                    )}
                    key={target.kind + id}
                    aria-label={name}
                    title={name}
                    onClick={() => {
                      desk.launch(target);
                    }}
                    onPointerDown={(event) => {
                      begin(event, { ...target, id: newId() }, "new");
                    }}
                  >
                    <AppIcon item={target} className="desk-recent-icon bg-transparent" />
                    <span className="desk-recent-name line-clamp-2 h-7 w-full text-center text-caption leading-3.5 wrap-break-word">
                      {name}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-label text-fg-2">Apps and hubs you open will show up here.</p>
          )
        }
      </Loaded>
    </>
  );
}

function Note({ item }: { readonly item: Extract<HomeTile, { kind: "note" }> }): ReactNode {
  const { desktop, edit } = useDesk();
  const [text, setText] = useState<string>();
  const save = (): void => {
    if (text !== undefined && text !== item.text) {
      edit({ op: "write", id: item.id, text });
    }
    setText(undefined);
  };
  return (
    <TextArea
      aria-label="Home note"
      value={text ?? item.text}
      maxLength={4000}
      className="mt-3 min-h-0 flex-1 resize-none border-0 p-0 dark:bg-transparent"
      readOnly={!desktop.canSave}
      placeholder="Write a Home note…"
      onChange={(event) => {
        setText(event.target.value);
      }}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setText(undefined);
          event.stopPropagation();
        }
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.currentTarget.blur();
        }
      }}
    />
  );
}

function contents(item: HomeTile): ReactNode {
  if ("target" in item || item.kind === "folder") {
    return null;
  }
  if (item.kind === "component") {
    return (
      <Suspense fallback={<LoadingLine />}>
        <AppWidget item={item} />
      </Suspense>
    );
  }
  if (item.kind === "number") {
    return <NumberWidget name={item.metric} short={item.h === 1} />;
  }
  if (item.kind === "note") {
    return <Note item={item} />;
  }
  const basic = {
    ask: <Ask />,
    chats: <Conversations />,
    tips: <GettingStarted short={item.h === 1} />,
    recents: <Recents />,
    fresh: <Freshness widget />,
    work: <InProgressWidget />,
  };
  return basic[item.kind];
}

export function Widget({ item }: { readonly item: HomeTile }): ReactNode {
  const look = item.kind === "note" ? "bg-warning-bg" : "bg-card";
  return (
    <div
      className={cn(
        "desk-content flex size-full flex-col gap-1.5 overflow-hidden rounded-card shadow-card",
        look,
        item.h === 1 ? "px-3.5 py-2" : "p-3.5",
      )}
    >
      {contents(item)}
    </div>
  );
}
