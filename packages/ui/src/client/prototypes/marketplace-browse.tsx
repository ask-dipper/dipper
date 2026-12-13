// Marketplace prototype. Compare browsing a storefront with searching a library.
import {
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  ChevronRight,
  ChevronDown,
  Circle,
  CircleCheck,
  Info,
  Layers,
  Paperclip,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { MENU, MENU_ITEM } from "../components/more-menu.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { useDemoChat } from "./marketplace-chat.ts";
import { Sparkline } from "../components/sparkline.tsx";
import {
  collections,
  entry,
  kinds,
  loading,
  missing,
  type Entry,
  type Kind,
  type Role,
} from "./marketplace-catalog.ts";

import {
  entries,
  progress,
  sections,
  audience,
  manages,
  type Demo,
} from "./marketplace-ownership.ts";
import { draftPath } from "./marketplace-draft.tsx";
import { Link } from "../navigation/router.tsx";
interface Browse {
  demo: Demo;
  open: (item: Entry) => void;
  role: Role;
  update: (patch: Partial<Demo>) => void;
}
export type Listing = Browse & { item: Entry };
export function toggle(values: string[], value: string): string[] {
  return values.includes(value) ? values.filter((v) => v !== value) : [...values, value];
}
export function status(item: Entry, demo: Demo): string {
  if (item.steps) {
    return progress(item, demo).label;
  }
  if (demo.models?.includes(item.id) === true) {
    return "Available";
  }
  if (item.sources) {
    return `${String(item.sources.filter(([name]) => loading(name, demo)).length)} of ${String(item.sources.length)} loading`;
  }
  if (item.kind === "Skills") {
    return demo.off.includes(item.id) ? "Off" : "On";
  }
  if (demo.choices[item.id] !== undefined) {
    if (demo.off.includes(item.id)) {
      return "Paused";
    }
    if (item.kind === "Data models") {
      return "For review";
    }
    return demo.drafts?.[item.id] ? "Draft saved" : "Set up";
  }
  const need = missing(item, demo)[0];
  if (need !== undefined) {
    return `Needs ${need}`;
  }
  return item.kind === "Data models" ? "Developer setup" : "Ready";
}
export function SkillSwitch({ item, demo, role, update }: Listing): ReactNode {
  const on = !demo.off.includes(item.id);
  const allowed = manages(item, demo, role);
  if (!allowed) {
    return <span className="text-fg-2">{on ? "On" : "Off"}</span>;
  }
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={`${item.title} · ${audience(item, demo)}`}
      className="inline-flex items-center gap-2 rounded-lg py-1 text-sm"
      onClick={() => {
        update({ off: toggle(demo.off, item.id) });
      }}
    >
      <span
        className={cn(
          "flex h-5 w-9 items-center rounded-full p-0.5",
          on ? "justify-end bg-info" : "bg-fg-3",
        )}
      >
        <span className="size-4 rounded-full bg-card" />
      </span>
      {on ? "On" : "Off"}
    </button>
  );
}
function Chart({ item }: { item: Entry }): ReactNode {
  if (!item.chart) {
    return null;
  }
  const [label, value, series] = item.chart;
  return (
    <span className="flex items-center gap-5 bg-selected/50 p-5">
      <span className="shrink-0 text-xs text-fg-2">
        {label}
        <strong className="mt-1 block text-xl font-semibold tracking-tight text-foreground">
          {value}
        </strong>
      </span>
      <span className="min-w-0 flex-1">
        <Sparkline current={series} previous={[]} className="h-14" />
      </span>
    </span>
  );
}
const plural = Object.keys(kinds);
const categories = ["All", ...plural];
const nav =
  "rounded-chip px-3 py-2 text-sm font-medium text-fg-2 hover:bg-hover aria-pressed:bg-selected aria-pressed:text-foreground";
const head = "text-lg font-semibold tracking-tight";
export const muted = "text-sm leading-6 text-fg-2";
const link = "inline-flex items-center gap-1.5 text-sm font-medium text-info hover:underline";
export function Icon({ kind }: { kind: Kind }): ReactNode {
  const Glyph = kinds[kind];
  return <Glyph aria-hidden className="size-4 shrink-0 text-fg-2" />;
}
export function useOpenListing(open: Listing["open"], demo: Demo): Listing["open"] {
  const start = useDemoChat();
  return (item) => {
    if (item.kind !== "Questions") {
      open(item);
      return;
    }
    const needed = missing(item, demo);
    start({
      title: item.title,
      prompt: item.title,
      reply: needed.length
        ? `I can’t answer this without **${needed.join(", ")}**. Open the question details to review the source or request access.`
        : `**Sample answer**\n\n${item.example}`,
    });
  };
}
export function BookmarkButton({ item, demo, update }: Listing): ReactNode {
  const saved = demo.saved ?? [];
  const on = saved.includes(item.id);
  const Mark = on ? BookmarkCheck : Bookmark;
  return (
    <button
      type="button"
      className="flex items-center gap-1.5 rounded-chip p-2 text-xs font-medium text-fg-2 hover:bg-hover aria-pressed:text-info"
      aria-pressed={on}
      onClick={() => {
        update({ saved: toggle(saved, item.id) });
      }}
    >
      <Mark className="size-4" />
      {on ? "Saved" : "Save for later"}
    </button>
  );
}
function listingStatus(item: Entry, demo: Demo): ReactNode {
  const label = status(item, demo);
  if (label !== "Complete") {
    return label;
  }
  return (
    <span className="inline-flex items-center gap-1 text-good">
      <CircleCheck aria-hidden className="size-4 text-good" />
      {label}
    </span>
  );
}
function Row(props: Listing) {
  const select = useOpenListing(props.open, props.demo);
  const { item, demo, open } = props;
  const draft = demo.drafts?.[item.id];
  return (
    <div className="flex items-center gap-2 border-b border-line-faint px-4 last:border-0 hover:bg-hover">
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-3 py-4 text-left"
        onClick={() => {
          select(item);
        }}
      >
        <Icon kind={item.kind} />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold wrap-anywhere">
            {draft?.title === "" ? item.title : (draft?.title ?? item.title)}
          </span>
          <span className="mt-1 block text-xs text-fg-2">
            {item.kind === "Skills"
              ? audience(item, demo)
              : draft
                ? `Private draft from ${item.title}`
                : item.description}
            {demo.skills?.[item.id]?.requested === true && (
              <span className="text-warning"> · Awaiting approval</span>
            )}
            {demo.saved?.includes(item.id) === true && <span className="text-info"> · Saved</span>}
          </span>
        </span>
        {item.kind !== "Questions" &&
          demo.notebook.notes.some((note) => note.home === item.id && note.suggested !== true) && (
            <Paperclip className="size-4 text-fg-3" aria-label="Has context" />
          )}
        <span className="hidden w-28 text-fg-2 @5xl:block">{item.kind}</span>
        <span className="hidden w-20 text-fg-2 @2xl:block">{item.by}</span>
        {item.kind !== "Skills" && !draft && (
          <span className="flex w-28 items-center justify-end gap-1.5 text-right text-xs text-fg-2">
            {item.kind === "Questions" && !missing(item, demo).length
              ? "Ask Dipper"
              : listingStatus(item, demo)}
          </span>
        )}
      </button>
      {draft && (
        <Link className="w-28 text-right text-sm text-info hover:underline" href={draftPath(item)}>
          Open draft
        </Link>
      )}
      {item.kind === "Questions" && (
        <button
          type="button"
          title="Question details and context"
          aria-label={`Details and context for ${item.title}`}
          className="rounded-control p-2 hover:bg-selected"
          onClick={() => {
            open(item);
          }}
        >
          {demo.notebook.notes.some((note) => note.home === item.id && note.suggested !== true) ? (
            <Paperclip className="size-4 text-info" />
          ) : (
            <Info className="size-4 text-fg-2" />
          )}
        </button>
      )}
      {item.kind === "Skills" && (
        <span className="w-28 text-right">
          <SkillSwitch {...props} />
        </span>
      )}
    </div>
  );
}
function Rows({ items, ...props }: Browse & { items: Entry[] }) {
  return (
    <div className="rounded-card bg-card shadow-card">
      {items.map((item) => (
        <Row key={item.id} {...props} item={item} />
      ))}
    </div>
  );
}
function Shelf({ items, ...props }: Browse & { items: Entry[] }) {
  if (items[0]?.kind !== "App templates" && items[0]?.kind !== "Collections") {
    return <Rows items={items} {...props} />;
  }
  return (
    <div className={cn("grid gap-4", items.length === 2 ? "@3xl:grid-cols-2" : "@3xl:grid-cols-3")}>
      {items.map((item) => (
        <button
          type="button"
          className="flex min-w-0 flex-col overflow-hidden rounded-card bg-card text-left shadow-card hover:shadow-pop"
          key={item.id}
          onClick={() => {
            props.open(item);
          }}
        >
          <span className="w-full">
            <Chart item={item} />
          </span>
          <span className="flex flex-1 flex-col p-5">
            <strong className="text-base font-semibold">{item.title}</strong>
            <span className={cn(muted, "mt-1 mb-4")}>{item.description}</span>
            <span className="mt-auto flex items-center justify-between text-xs text-fg-2">
              {item.by}
              <span className="flex items-center gap-1 font-medium">
                {item.kind === "App templates" ? "Preview app" : listingStatus(item, props.demo)}
                <ChevronRight className="size-4" />
              </span>
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}
function Feature({ item, demo, open }: Listing) {
  const { started, complete, included } = progress(item, demo);
  return (
    <button
      type="button"
      className="group grid w-full items-center gap-x-10 gap-y-5 rounded-card bg-card p-6 text-left shadow-card hover:shadow-pop @3xl:grid-cols-[1.2fr_1fr] @3xl:px-8 @3xl:py-7"
      onClick={() => {
        open(item);
      }}
    >
      <span>
        <strong className="block text-xl font-semibold tracking-tight">{item.title}</strong>
        <span className={cn(muted, "mt-2 mb-4 block max-w-md")}>{item.description}</span>
        <span className={link}>
          {complete ? "Review collection" : started ? "Resume setup" : "Explore collection"}
          <ArrowRight className="size-4" />
        </span>
      </span>
      <span className="grid gap-3">
        {included.map(([id]) => {
          const part = entry(id);
          return (
            <span key={id} className="flex items-center gap-3">
              {demo.done.includes(id) ? (
                <CircleCheck className="size-5 text-good" />
              ) : (
                <Circle className="size-5 text-line-strong" />
              )}
              <span className="font-medium">{part.title}</span>
              <span className="ml-auto text-xs text-fg-2">{part.kind}</span>
            </span>
          );
        })}
      </span>
    </button>
  );
}
export interface Results extends Browse {
  filter: string;
  setFilter: (name: string) => void;
  category: string;
  choose: (value: string) => void;
  results: Entry[];
  ready: boolean;
  setReady: (value: boolean) => void;
  searching: boolean;
}
function Empty() {
  return (
    <p className="py-10 text-center text-fg-2">
      Nothing matches. Try a shorter search or clear a filter.
    </p>
  );
}
export function StorefrontView(props: Results): ReactNode {
  const { results, category, choose, searching } = props;
  const browsing = category === "All" && !searching;
  const featured =
    collections.find((item) => {
      const { started, complete } = progress(item, props.demo);
      return started && !complete;
    }) ?? entry("stock");
  return (
    <div className="space-y-7">
      <nav aria-label="Explore categories" className="flex flex-wrap gap-1">
        {categories.map((name) => (
          <button
            key={name}
            type="button"
            className={nav}
            aria-pressed={category === name}
            onClick={() => {
              choose(name);
            }}
          >
            {name}
          </button>
        ))}
      </nav>
      {browsing && (
        <section>
          <h2 className={cn(head, "mb-3 flex items-center gap-2")}>
            <Layers className="size-5 text-info" />
            Featured collection{" "}
            <span className="text-xs font-medium tracking-normal text-fg-2">
              {listingStatus(featured, props.demo)}
            </span>
          </h2>
          <Feature {...props} item={featured} />
        </section>
      )}
      {results.length === 0 && <Empty />}
      {(browsing ? ["App templates", "Questions", "Collections", ...plural.slice(3)] : plural).map(
        (name) => {
          const items = results.filter(
            (item) => item.kind === name && (!browsing || item.id !== featured.id),
          );
          if (!items.length) {
            return null;
          }
          return (
            <section key={name}>
              <div className="mb-3 flex items-center justify-between">
                <h2 className={head}>
                  {browsing && name === "Collections"
                    ? "More collections"
                    : name === "Questions"
                      ? "Question gallery"
                      : name}
                </h2>
                {browsing &&
                  results.filter((record) => record.kind === name).length >
                    items.slice(0, 3).length && (
                    <button
                      className={link}
                      type="button"
                      onClick={() => {
                        choose(name);
                      }}
                    >
                      See all {name.toLowerCase()}
                      <ChevronRight className="size-4" />
                    </button>
                  )}
              </div>
              <Shelf {...props} items={browsing ? items.slice(0, 3) : items} />
            </section>
          );
        },
      )}
    </div>
  );
}
const filters = [
  "All in library",
  "Mine",
  "Shared with me",
  "Acme",
  "In progress",
  "Completed",
  "Saved for later",
  "For review",
];
const descriptions: Record<string, string> = {
  "All in library": "Things you’ve made, saved or started, plus what others share with you.",
  Mine: "Your skills, private app drafts and setups. Changes to a draft don’t affect the original template.",
  "Shared with me":
    "You’re using someone else’s live version. Make a copy to change it independently.",
  Acme: "Resources available across Acme. People still use their own data access.",
  "In progress": "Resume a collection, continue editing a draft or review a setup.",
  "Saved for later": "Bookmarks are private. Saving a listing doesn’t install or run it.",
  Completed:
    "Collections where you’ve verified every included result. Open one to review or change your checklist.",
  "For review": "Skills awaiting approval and collection requests waiting on a developer.",
};
export function LibraryView(props: Results): ReactNode {
  const { filter, setFilter, ready, setReady } = props;
  const library = entries(props.demo).filter((item) => sections(item, props.demo).length > 0);
  const matches = (item: Entry, name: string) =>
    name === "All in library" || sections(item, props.demo).includes(name);
  const items = props.results.filter(
    (item) =>
      sections(item, props.demo).length > 0 &&
      matches(item, filter) &&
      (!ready ||
        ["Ready", "On", "Set up", "Draft saved", "Complete", "Available"].includes(
          status(item, props.demo),
        )),
  );
  return (
    <div className="grid items-start gap-6 @3xl:grid-cols-[195px_minmax(0,1fr)]">
      <nav aria-label="Library filters" className="flex flex-wrap gap-1 @3xl:flex-col">
        {filters.map((name) => (
          <button
            type="button"
            className={cn(
              nav,
              "flex items-center justify-between gap-2 aria-pressed:font-semibold",
            )}
            key={name}
            aria-pressed={filter === name}
            onClick={() => {
              setFilter(name);
              props.choose("All");
              setReady(false);
            }}
          >
            <span>{name}</span>
            <span className="text-xs text-fg-2">
              {library.filter((item) => matches(item, name)).length}
            </span>
          </button>
        ))}
      </nav>
      <section className="min-w-0">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold tracking-tight">{filter}</h2>
          <div className="flex flex-wrap items-center gap-4">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label={`Filter by type: ${props.category}`}
                >
                  {props.category === "All" ? "All types" : props.category}
                  <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className={MENU}>
                {categories.map((name) => (
                  <DropdownMenuItem
                    key={name}
                    className={cn(MENU_ITEM, name === props.category && "bg-selected")}
                    onSelect={() => {
                      props.choose(name);
                    }}
                  >
                    {name === "All" ? "All types" : name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <label className="flex items-center gap-2 text-xs text-fg-2">
              <input
                type="checkbox"
                checked={ready}
                onChange={() => {
                  setReady(!ready);
                }}
              />
              Ready to use
            </label>
          </div>
        </div>
        <p className={cn(muted, "mb-5")}>{descriptions[filter]}</p>
        {items.length ? (
          <Rows items={items} {...props} />
        ) : (
          <div className="rounded-card bg-card p-8 text-center shadow-card">
            <h3 className="font-semibold">
              {filter === "For review" ? "No matching requests" : "Nothing here yet"}
            </h3>
            <p className={cn(muted, "mt-2")}>
              {props.category !== "All" || props.searching || ready
                ? "Try clearing your search or changing the filters."
                : "Open Explore to find something to save or try."}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
