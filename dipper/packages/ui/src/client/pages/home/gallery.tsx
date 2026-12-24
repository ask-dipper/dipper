// Add offers only what this visitor may open. A drag can pick its spot. A click takes the next gap.
import { canBeOnHome, type HomeAddition, type Metric } from "@dipper/core/browser";
import {
  ChartLineIcon,
  ClockIcon,
  FolderIcon,
  HistoryIcon,
  LightbulbIcon,
  MessageCircleIcon,
  MessagesSquareIcon,
  PlusIcon,
  StickyNoteIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { Bird } from "../../brand/bird.tsx";
import { skillTitle } from "../../chat/skills.ts";
import { SearchBox } from "../../components/search-box.tsx";
import { useLoad } from "../../data/load.ts";
import { Loaded } from "../../states/loaded.tsx";
import { Problem } from "../../states/problem.tsx";
import { newId, useDesk, WIDGET_NAMES } from "./desk.ts";
import { usePanelFocus } from "./frames.ts";
import { useDrag } from "./drag.ts";
import { AppIcon } from "./icons.tsx";
import type { GalleryTab } from "./surfaces.ts";

type Unplaced<T> = T extends { id: string } ? Omit<T, "id"> : never;
interface Entry {
  title: string;
  detail: string;
  item: Unplaced<HomeAddition>;
  Icon?: LucideIcon;
}

type Basic = Exclude<keyof typeof WIDGET_NAMES, "number" | "component" | "note">;
function basics(chat: boolean): Entry[] {
  const widget = (kind: Basic, detail: string, Icon?: LucideIcon): Entry => ({
    title: WIDGET_NAMES[kind],
    detail,
    item: { kind },
    ...(Icon ? { Icon } : {}),
  });
  return [
    ...(chat
      ? [
          widget("chats", "Come back to a reply", MessagesSquareIcon),
          widget("ask", "Ask a question with @ mentions", MessageCircleIcon),
        ]
      : []),
    widget("recents", "Your latest apps and hubs", HistoryIcon),
    widget("tips", "One thing to try at a time", LightbulbIcon),
    widget("bird", "See changes and waiting work"),
    widget("fresh", "How current your numbers are", ClockIcon),
    {
      title: "Note",
      detail: "Leave yourself a reminder",
      item: { kind: "note", text: "" },
      Icon: StickyNoteIcon,
    },
    {
      title: "Folder",
      detail: "Drop shortcuts inside",
      item: { kind: "folder", inside: [], name: "New folder" },
      Icon: FolderIcon,
    },
  ];
}

function Preview({ item, Icon }: Entry): ReactNode {
  if ("target" in item) {
    return <AppIcon item={item} className="size-10 ring-1 ring-border" />;
  }
  return (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-control bg-sunken text-fg-2">
      {Icon ? <Icon className="size-5" aria-hidden="true" /> : <Bird size={32} />}
    </span>
  );
}

function AddChoice({ entry }: { readonly entry: Entry }): ReactNode {
  const { edit, close, narrow } = useDesk();
  const { begin } = useDrag();
  const { item, title, detail } = entry;
  return (
    <button
      type="button"
      className={cn(
        "group flex w-full items-center gap-3 rounded-control p-2 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring",
        !narrow && "cursor-grab touch-pan-y",
      )}
      onClick={() => {
        edit({ op: "add", item: { ...item, id: newId() } });
        close();
      }}
      onPointerDown={(event) => {
        begin(event, { ...item, id: newId() }, "new");
      }}
    >
      <span className="sr-only">Add </span>
      <span className={narrow ? undefined : "touch-none"}>
        <Preview {...entry} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">{title}</span>
        <span className="block truncate text-xs text-fg-3">{detail}</span>
      </span>
      <PlusIcon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
    </button>
  );
}

function Options({ all, query }: { readonly all: Entry[]; readonly query: string }): ReactNode {
  const choices = all.filter((row) =>
    `${row.title} ${row.detail}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  if (!choices.length) {
    return (
      <p className="p-3 text-[13px] text-fg-2">
        {query.trim() ? "No matches here." : "Nothing to add here yet."}
      </p>
    );
  }
  return choices.map((entry, index) => (
    <AddChoice key={entry.title + String(index)} entry={entry} />
  ));
}

function AddLink(): ReactNode {
  const { edit, close } = useDesk();
  const [target, url] = useState("");
  const [name, title] = useState("");
  const [problem, warn] = useState<string>();
  const add = (): void => {
    const parsed = URL.canParse(target) ? new URL(target) : undefined;
    if (parsed?.protocol !== "https:" || parsed.username || parsed.password) {
      warn("Use an HTTPS address without a username or password.");
      return;
    }
    const item = {
      id: newId(),
      kind: "link" as const,
      target: parsed.href,
      ...(name.trim() ? { name: name.trim() } : {}),
    };
    edit({ op: "add", item });
    close();
  };
  return (
    <form
      className="flex flex-col gap-4 p-2 text-[13px]"
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
    >
      <label className="flex flex-col gap-1">
        Link address
        <Input
          type="url"
          placeholder="https://"
          value={target}
          maxLength={2048}
          required
          onChange={(event) => {
            url(event.target.value);
          }}
        />
      </label>
      <label className="flex flex-col gap-1">
        Name on Home (optional)
        <Input
          value={name}
          maxLength={100}
          onChange={(event) => {
            title(event.target.value);
          }}
        />
      </label>
      <Problem text={problem} />
      <Button type="submit" className="self-start">
        Add link
      </Button>
    </form>
  );
}

function numbers(metrics: Metric[], chosen: Set<string>): Entry[] {
  return metrics.flatMap((metric): Entry[] => {
    const { name, title } = metric;
    const icon: Entry = {
      title,
      detail: "Metric shortcut",
      item: { kind: "metric", target: name },
    };
    if (!canBeOnHome(metric) || chosen.has(name)) {
      return [icon];
    }
    return [
      {
        title,
        detail: "Live number",
        Icon: ChartLineIcon,
        item: { kind: "number", metric: name },
      },
      icon,
    ];
  });
}

interface GalleryProps {
  readonly tab: GalleryTab;
}
function AppChoices({ query }: { readonly query: string }): ReactNode {
  const { apps, hubs } = useDesk();
  return (
    <Loaded load={apps}>
      {(appsList) => (
        <Loaded load={hubs}>
          {(hubsList) => (
            <Options
              query={query}
              all={[
                ...appsList.map(({ id, title }): Entry => ({
                  title,
                  detail: "App",
                  item: { kind: "app", target: id },
                })),
                ...hubsList.map(({ id, title }): Entry => ({
                  title,
                  detail: "Hub",
                  item: { kind: "hub", target: id },
                })),
              ]}
            />
          )}
        </Loaded>
      )}
    </Loaded>
  );
}

function ChartChoices({ query }: { readonly query: string }): ReactNode {
  const { api } = useDesk();
  const charts = useLoad(api.listHomeWidgets);
  return (
    <Loaded load={charts}>
      {(rows) => (
        <Options
          query={query}
          all={rows.map(({ app, appTitle, kind, component, title }) => ({
            title,
            detail: `${appTitle} · ${kind}`,
            Icon: ChartLineIcon,
            item: { kind: "component", app, component },
          }))}
        />
      )}
    </Loaded>
  );
}

function Choices({ tab, query }: GalleryProps & { readonly query: string }): ReactNode {
  const { chat, metrics, skills, desktop } = useDesk();
  const list = (all: Entry[]) => <Options query={query} all={all} />;
  switch (tab) {
    case "Widgets":
      return list(basics(chat !== undefined));
    case "Links":
      return <AddLink />;
    case "Apps":
      return <AppChoices query={query} />;
    case "Charts":
      return <ChartChoices query={query} />;
    case "Numbers": {
      const chosen = new Set(
        desktop.layout.items.flatMap((item) => (item.kind === "number" ? [item.metric] : [])),
      );
      return <Loaded load={metrics}>{(rows) => list(numbers(rows, chosen))}</Loaded>;
    }
    case "Conversations":
      return list(
        (chat?.conversations ?? [])
          .filter((row) => row.title !== "")
          .map(({ id, title }) => ({
            title,
            detail: "Conversation",
            item: { kind: "chat", target: id },
          })),
      );
    case "Skills":
      return (
        <Loaded load={skills}>
          {(rows) =>
            list(
              rows.map(({ name, description }) => ({
                title: skillTitle(name),
                detail: description,
                item: { kind: "skill", target: name },
              })),
            )
          }
        </Loaded>
      );
  }
}

export function Gallery({ tab: start }: GalleryProps): ReactNode {
  const { close, chat, narrow } = useDesk();
  const ref = usePanelFocus();
  const [tab, pick] = useState(start);
  const [query, search] = useState("");
  const tabs: GalleryTab[] = ["Widgets", "Apps", "Numbers", "Charts", "Links"];
  if (chat) {
    tabs.push("Conversations", "Skills");
  }
  return (
    <section
      ref={ref}
      tabIndex={-1}
      data-home-panel=""
      role="dialog"
      aria-label="Add to Home"
      className="desk-open absolute outline-none bottom-2 left-[max(0.5rem,calc(50%-744px))] z-20 flex h-[min(580px,calc(100%-1rem))] w-[min(360px,calc(100%-1rem))] flex-col overflow-hidden rounded-card border bg-popover text-popover-foreground shadow-pop"
    >
      <div className="flex shrink-0 flex-col gap-3 border-b p-4">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Add to Home</h2>
          <Button variant="ghost" size="icon-xs" aria-label="Close Add" onClick={close}>
            <XIcon />
          </Button>
        </div>
        <div className="flex flex-wrap gap-1">
          {tabs.map((name) => (
            <button
              type="button"
              key={name}
              aria-pressed={tab === name}
              className="rounded-control px-2.5 py-1.5 text-[13px] font-medium text-fg-2 hover:bg-hover aria-pressed:bg-selected aria-pressed:text-foreground"
              onClick={() => {
                pick(name);
                search("");
              }}
            >
              {name}
            </button>
          ))}
        </div>
        {tab === "Links" ? null : (
          <SearchBox label={`Find ${tab.toLowerCase()}`} words={query} onWords={search} />
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2" key={tab}>
        <Choices tab={tab} query={query} />
      </div>
      {!narrow && tab !== "Links" ? (
        <p className="border-t px-4 py-2.5 text-xs text-fg-3">
          Click to add, or drag to choose a spot.
        </p>
      ) : null}
    </section>
  );
}
