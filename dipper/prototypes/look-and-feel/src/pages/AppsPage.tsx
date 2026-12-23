import { Plus, Search } from "lucide-react";
import { useState } from "react";
import { type ChatIntro, ChatPanel } from "@/chat/ChatPanel";
import { AppList, ArchivedList, Empty, HubHeader } from "@/library/AppList";
import { appsFor, archivedHubs, countsFor, hubOf, type QuickFilter, type Scope } from "@/library/model";
import { Rail } from "@/library/Rail";
import { TopBar } from "@/shell/TopBar";
import { Button, Pill } from "@/ui/primitives";

const intros: Record<"app" | "hub", ChatIntro> = {
  app: {
    line: "What app should we build?",
    hint: "Describe it and I'll draft it. Nobody else sees it until you publish.",
    suggestions: ["Weekly returns by reason, with the top products", "This holiday season against last year's", "Margin for each wholesale account"],
    placeholder: "Describe the app you want…",
  },
  hub: {
    line: "Which apps should this hub hold?",
    hint: "A hub shows its apps as tabs with shared filters.",
    suggestions: ["Ad spend, Email campaigns, and New customers", "A Finance hub with Contribution margin and Wholesale"],
    placeholder: "Name the hub and its apps…",
  },
};

const filterLabels: [QuickFilter, string][] = [
  ["all", "All"],
  ["pinned", "Pinned"],
  ["mine", "Mine"],
  ["recent", "Recently opened"],
  ["drafts", "Drafts"],
];

const titles = { all: "All apps", none: "Not in a hub", archived: "Archived" };

function emptyText(filter: QuickFilter, query: string) {
  if (query.trim()) return `No apps match "${query.trim()}".`;
  if (filter === "pinned") return "Nothing pinned here. Pin an app from its ⋯ menu to keep it on Home.";
  if (filter === "drafts") return "No drafts. Start one with New app.";
  return "No apps here yet.";
}

export type AppsPageProps = {
  /** Editors see Mine, Drafts, New app, New hub, Archived, and Rename and Archive in each menu. */
  editor?: boolean;
  scope?: Scope;
  filter?: QuickFilter;
  query?: string;
  /** The chat a "New app" or "New hub" click opens. */
  chat?: "app" | "hub" | null;
  /** Opens the avatar menu, for screenshots. */
  accountOpen?: boolean;
};

/** Find and open any app or hub. Changes live in each row's ⋯ menu; new apps start in chat. */
export function AppsPage({ editor = true, scope: s = "all", filter: f = "all", query: q = "", chat: c = null, accountOpen }: AppsPageProps) {
  const [scope, setScope] = useState<Scope>(s);
  const [filter, setFilter] = useState<QuickFilter>(f);
  const [query, setQuery] = useState(q);
  const [chat, setChat] = useState(c);
  const hub = hubOf(scope);
  const counts = countsFor(scope);
  const apps = appsFor(scope, filter, query);
  // Viewers can't make apps, so Mine and Drafts are for editors.
  const filters = filterLabels.filter(([key]) => editor || (key !== "drafts" && key !== "mine"));
  const pick = (next: Scope) => {
    setScope(next);
    setFilter("all");
  };

  return (
    <div className="flex h-screen flex-col bg-page">
      <TopBar page="apps" accountOpen={accountOpen} />
      <div className="flex min-h-0 flex-1">
        <main className="min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-[1200px] flex-col gap-6 px-[var(--page-padding)] pt-8 pb-16">
            <header className="flex items-center justify-between">
              <h1 className="text-[28px] font-bold tracking-tight text-fg">Apps</h1>
              {editor && (
                <Button variant="primary" onClick={() => setChat("app")}>
                  <Plus /> New app
                </Button>
              )}
            </header>
            <div className="grid grid-cols-[220px_minmax(0,1fr)] items-start gap-8">
              <Rail scope={scope} onScope={pick} editor={editor} onNewHub={() => setChat("hub")} />
              <section className="flex min-w-0 flex-col gap-4">
                {hub ? (
                  <HubHeader hub={hub} count={counts.all} editor={editor} />
                ) : (
                  <h2 className="text-[18px] font-semibold tracking-tight text-fg">
                    {titles[scope === "all" || scope === "none" ? scope : "archived"]}{" "}
                    <span className="text-[14px] font-normal text-fg-3">
                      {scope === "archived" ? apps.length + archivedHubs.length : counts.all}
                    </span>
                  </h2>
                )}
                {scope === "archived" ? (
                  <ArchivedList apps={apps} hubs={archivedHubs} />
                ) : (
                  <>
                    <label className="flex h-11 items-center gap-2.5 rounded-control border border-line bg-card px-3.5 text-fg-3 focus-within:border-fg-3">
                      <Search className="size-[18px]" />
                      <input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder={hub ? `Search apps in ${hub.name}` : "Search apps"}
                        className="flex-1 bg-transparent text-[14px] text-fg outline-none placeholder:text-fg-3"
                      />
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {filters.map(([key, label]) => (
                        <Pill key={key} selected={filter === key} onClick={() => setFilter(key)}>
                          {label} <span className="font-normal text-fg-3 tabular-nums">{counts[key]}</span>
                        </Pill>
                      ))}
                    </div>
                    {apps.length ? <AppList apps={apps} filter={filter} editor={editor} /> : <Empty>{emptyText(filter, query)}</Empty>}
                  </>
                )}
              </section>
            </div>
          </div>
        </main>
        {chat && <ChatPanel intro={intros[chat]} />}
      </div>
    </div>
  );
}
