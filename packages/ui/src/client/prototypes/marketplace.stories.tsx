// PROTOTYPE: Explore and Library are two views of Discover, next to Home and Apps.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { BookOpen, RotateCcw } from "lucide-react";
import { Component } from "@dipper/core/browser";
import { useRef, useState } from "react";
import { navigate, useSearch } from "../navigation/router.tsx";
import { customizeDraft, makeDraft, draftPath, type DemoDraft } from "./marketplace-draft.tsx";
import { atAddress } from "../../../stories/address.ts";
import Type from "typebox";
import { Value } from "typebox/value";
import { Button } from "../../vendor/shadcn/button.tsx";
import { DiscoverShell } from "./marketplace-shell.tsx";
import { APPS_NOW, MAYA } from "../../../stories/sample.ts";
import { AppsPage } from "../pages/apps/apps.tsx";
import { HomePage } from "../pages/home/home.tsx";
import { SearchBox } from "../components/search-box.tsx";
import { Segmented } from "../components/segmented.tsx";
import { LibraryView, StorefrontView } from "./marketplace-browse.tsx";
import { entries, SkillRecord, PlanRecord, access, type Demo } from "./marketplace-ownership.ts";
import { roles, type Entry, type Role } from "./marketplace-catalog.ts";
import { Detail, inPanel } from "./marketplace-detail.tsx";
import { NewListing } from "./marketplace-new.tsx";

import { ContextLibrary, openContext } from "./context-library.tsx";
import { TradingPreview } from "./context-workbench.tsx";
import { blank, exampleBook, Notebook, refundDecision } from "./context-sample.ts";

const initialDemo: Demo = {
  done: ["cover"],
  off: ["promo"],
  shared: [],
  skills: {},
  saved: ["basket", "repeat"],
  choices: { cover: "Last 28 days", dip: "More than 20%", brief: "Monday at 9 am" },
  notebook: exampleBook,
};
const key = "dipper.storybook.marketplace.v2";
const strings = Type.Array(Type.String());
const DemoSchema = Type.Object({
  notebook: Type.Optional(Notebook),
  done: strings,
  plans: Type.Optional(Type.Record(Type.String(), PlanRecord)),
  models: Type.Optional(strings),
  enabled: Type.Optional(strings),
  off: strings,
  shared: strings,
  skills: Type.Optional(Type.Record(Type.String(), SkillRecord)),
  saved: Type.Optional(strings),
  drafts: Type.Optional(
    Type.Record(
      Type.String(),
      Type.Object({ title: Type.String(), setting: Type.String(), cards: Type.Array(Component) }),
    ),
  ),
  choices: Type.Record(Type.String(), Type.String()),
  files: Type.Optional(
    Type.Array(Type.Object({ item: Type.String(), name: Type.String(), text: Type.String() })),
  ),
});
function restore(): Demo {
  try {
    const stored = window.localStorage.getItem(key);
    const raw: unknown = JSON.parse(
      stored ?? window.localStorage.getItem("dipper.storybook.marketplace.v1") ?? "null",
    );
    if (!Value.Check(DemoSchema, raw)) {
      return initialDemo;
    }
    // Older Discover demos stored Markdown attachments separately.
    const { files, notebook, ...rest } = raw;
    const imported = (files ?? []).map((file) => ({
      ...blank(file.item, 0),
      id: crypto.randomUUID(),
      title: file.name.replace(/\.md$/i, ""),
      body: file.text,
    }));
    return {
      ...initialDemo,
      ...rest,
      notebook:
        notebook && stored === null
          ? { ...notebook, notes: [...notebook.notes, refundDecision] }
          : (notebook ?? { ...exampleBook, notes: [...exampleBook.notes, ...imported] }),
      choices: { ...initialDemo.choices, ...rest.choices },
    };
  } catch {
    return initialDemo;
  }
}
const views = { Explore: StorefrontView, Library: LibraryView };
type ViewName = keyof typeof views;
function Discover({ initial }: { initial: ViewName }) {
  const [variant, show] = useState(initial);
  const [role, setRole] = useState<Role>("Admin");
  const [demo, setDemo] = useState(restore);
  const [saved, setSaved] = useState(true);
  const [words, search] = useState("");
  const [category, choose] = useState("All");
  const [filter, setFilter] = useState("All in library");
  const [ready, setReady] = useState(false);
  const [generation, restart] = useState(0);
  const [story] = useState(() => {
    const url = new URL(location.href);
    for (const param of [
      "context",
      "section",
      "listing",
      "detail",
      "demoPage",
      "filter",
      "q",
      "sort",
      "show",
      "hub",
    ]) {
      url.searchParams.delete(param);
    }
    return url;
  });
  const catalog = entries(demo);
  const params = new URLSearchParams(useSearch());
  const context = params.get("context");
  const section = params.get("section") ?? "notes";
  const stack = (params.get("listing") ?? "")
    .split(",")
    .flatMap((id) => catalog.filter((record) => record.id === id));
  function display(items: Entry[]) {
    const url = new URL(story);
    if (items.length) {
      url.searchParams.set("listing", items.map((record) => record.id).join(","));
    } else {
      url.searchParams.delete("listing");
    }
    navigate(url.href);
    if (!inPanel(items.at(-1)) && !inPanel(stack.at(-1))) {
      window.scrollTo(0, 0);
    }
  }
  const current = useRef(demo);
  const [resetting, reset] = useState(false);
  const active = stack.at(-1);
  // Keep the collection or connector visible behind its child panel.
  const page = inPanel(active) ? stack.at(-2) : active;
  function update(patch: Partial<Demo>) {
    const next = { ...current.current, ...patch };
    current.current = next;
    setDemo(next);
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
      setSaved(true);
    } catch {
      setSaved(false);
    }
  }
  function saveDraft(record: Entry, draft: DemoDraft) {
    update({
      drafts: { ...current.current.drafts, [record.id]: draft },
      choices: { ...current.current.choices, [record.id]: draft.setting },
    });
  }
  const query = words.trim().toLowerCase();
  const results = catalog.filter(
    (record) =>
      (variant === "Library" || record.by !== "You" || access(record, demo).includes("Acme")) &&
      (category === "All" || category === record.kind) &&
      [
        record.title,
        demo.drafts?.[record.id]?.title,
        record.kind,
        record.by,
        record.description,
        ...(record.needs ?? []),
        ...(record.sources?.flat() ?? []),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query),
  );
  const browse = {
    demo,
    role,
    update,
    open: (next: Entry) => {
      const previous = stack.findIndex((item) => item.id === next.id);
      const base = inPanel(active) && inPanel(next) ? stack.slice(0, -1) : stack;
      display(previous < 0 ? [...base, next] : stack.slice(0, previous + 1));
    },
  };
  const View = views[variant];
  return (
    <DiscoverShell
      key={`${String(generation)}-${context === "trading" ? "trading" : "shell"}`}
      trading={context === "trading"}
      story={story}
      role={role}
      drafts={demo.drafts}
      saveDraft={saveDraft}
      customize={(entry, setting) => {
        const draft = current.current.drafts?.[entry.id];
        if (draft) {
          saveDraft(entry, customizeDraft(entry, draft, setting));
        }
      }}
      pagesFor={(api) => [
        {
          path: "/",
          current: "home",
          page: () => <HomePage api={api} now={APPS_NOW} name="Maya Chen" />,
        },
        {
          path: "/apps",
          current: "apps",
          page: () => (
            <AppsPage api={api} now={APPS_NOW} person={{ email: MAYA.current, editor: true }} />
          ),
        },
      ]}
    >
      <div className="@container text-sm text-foreground tabular-nums [&_button]:cursor-pointer [&_button:disabled]:cursor-default [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-ring">
        {!saved && (
          <p role="alert" className="mb-3 text-bad">
            Browser storage is unavailable or full. Changes will be lost on reload.
          </p>
        )}
        {context === "trading" ? (
          <TradingPreview
            section={section}
            role={role}
            book={demo.notebook}
            save={(notebook) => {
              update({ notebook });
            }}
          />
        ) : context !== null ? (
          <ContextLibrary
            key={`${context}:${section}`}
            home={context}
            latest={() => current.current.notebook}
            section={section}
            role={role}
            demo={demo}
            update={update}
            close={() => {
              display(stack);
            }}
            open={(record) => {
              display([record]);
            }}
          />
        ) : (
          <>
            <main hidden={page !== undefined} className="mx-auto max-w-6xl px-5 pt-8 pb-28 sm:px-8">
              <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-5">
                  <h1 className="text-[28px] font-bold tracking-tight">Discover</h1>
                  <Segmented<ViewName>
                    label="Discover view"
                    look="view"
                    choices={[
                      { value: "Explore", label: "Explore" },
                      { value: "Library", label: "Library" },
                    ]}
                    value={variant}
                    onChange={show}
                  />
                </div>
                <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
                  <SearchBox
                    className="min-w-40 flex-1 sm:w-72 sm:flex-none"
                    label="Search skills, templates and more"
                    size="medium"
                    words={words}
                    onWords={(value) => {
                      search(value);
                      choose("All");
                    }}
                  />
                  <Button
                    variant="ghost"
                    onClick={() => {
                      openContext();
                    }}
                  >
                    <BookOpen />
                    Context
                  </Button>
                  <NewListing
                    category={category}
                    createSkill={(title, method) => {
                      const id = crypto.randomUUID();
                      update({
                        skills: { ...current.current.skills, [id]: { title, method, access: [] } },
                      });
                      show("Library");
                      setFilter("Mine");
                      setReady(false);
                      choose("Skills");
                      search("");
                      display([]);
                    }}
                  />
                </div>
              </div>
              <View
                {...browse}
                filter={filter}
                setFilter={setFilter}
                ready={ready}
                setReady={setReady}
                results={results}
                category={category}
                choose={(value) => {
                  choose(value);
                  window.scrollTo(0, 0);
                }}
                searching={query.length > 0}
              />
            </main>
            {(!active || active.steps) && (
              <aside
                aria-label="Prototype controls"
                className="fixed inset-x-0 bottom-4 mx-auto flex w-fit max-w-[96%] flex-wrap items-center justify-center gap-1 rounded-control bg-primary px-2 py-1.5 text-xs text-primary-foreground shadow-pop"
              >
                {resetting ? (
                  <>
                    <span className="px-2">Reset all demo changes and notes?</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        update({ ...initialDemo, drafts: {} });
                        choose("All");
                        setFilter("All in library");
                        setReady(false);
                        search("");
                        restart(generation + 1);
                        reset(false);
                      }}
                    >
                      Reset demo
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        reset(false);
                      }}
                    >
                      Cancel
                    </Button>
                  </>
                ) : (
                  <>
                    <span className="px-2">Preview as</span>
                    <div className="text-foreground">
                      <Segmented
                        look="view"
                        label="Role"
                        choices={roles.map((value) => ({ value, label: value }))}
                        value={role}
                        onChange={setRole}
                      />
                    </div>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Reset demo"
                      title="Reset demo"
                      onClick={() => {
                        reset(true);
                      }}
                    >
                      <RotateCcw />
                    </Button>
                  </>
                )}
              </aside>
            )}
            {stack
              .filter((record) => record === active || record === page)
              .map((item) => (
                <Detail
                  key={item.id}
                  {...browse}
                  item={item}
                  parent={stack[stack.indexOf(item) - 1]}
                  close={() => {
                    display([]);
                  }}
                  back={
                    stack.length > 1
                      ? () => {
                          display(stack.slice(0, -1));
                        }
                      : undefined
                  }
                  createDraft={(value) => {
                    if (!current.current.drafts?.[item.id]) {
                      saveDraft(item, makeDraft(item, value));
                    }
                    navigate(draftPath(item));
                  }}
                  recordChoice={(value) => {
                    update({ choices: { ...current.current.choices, [item.id]: value } });
                  }}
                />
              ))}
          </>
        )}
      </div>
    </DiscoverShell>
  );
}
const meta = {
  id: "prototypes-marketplace",
  title: "Prototypes/Discover",
  component: Discover,
  beforeEach: atAddress(""),
  parameters: { layout: "fullscreen" },
  args: { initial: "Explore" },
} satisfies Meta<typeof Discover>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Storefront: Story = { name: "Explore" };
export const Library: Story = { args: { initial: "Library" } };
export const Collection: Story = {
  name: "Collection · Bring customers back",
  beforeEach: atAddress("?listing=loyal"),
};
export const Context: Story = { name: "Context · Library", beforeEach: atAddress("?context=all") };
export const ObjectContext: Story = {
  name: "Context · Shopify",
  beforeEach: atAddress("?context=shopify&listing=shopify"),
};
export const Personal: Story = {
  name: "Context · Personal",
  beforeEach: atAddress("?context=all&section=personal"),
};
export const ContextInChat: Story = {
  name: "Context · In chat",
  beforeEach: atAddress("?context=trading&section=chat"),
};
export const ContextInApp: Story = {
  name: "Context · In an app",
  beforeEach: atAddress("?context=trading&section=chart"),
};
export const ContextHealth: Story = {
  name: "Context · Health",
  beforeEach: atAddress("?context=health"),
};
