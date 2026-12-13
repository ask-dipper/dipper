import {
  categories,
  matchesListing,
  type Listing,
  type LibraryFilter,
  type Category,
} from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { SearchBox } from "../../components/search-box.tsx";
import { Segmented } from "../../components/segmented.tsx";
import { useCurrent } from "../context/live.ts";
import { BookOpen } from "lucide-react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { contextPath } from "../context/notes-api.ts";
import { Link, navigate, useSearch } from "../../navigation/router.tsx";
import { CardError } from "../../states/tile-states.tsx";
import { usePageTitle } from "../../states/title.ts";
import { catalogueApi, discoverPath } from "./catalogue-api.ts";
import { NewItem } from "./new-item.tsx";
import { ItemDetail } from "./detail.tsx";
import { ConnectorTiles, Rows, Library, noMatches, filterButton } from "./rows.tsx";

const views = [
  { value: "Explore", label: "Explore" },
  { value: "Library", label: "Library" },
];
const kinds: readonly (Category | "All")[] = ["All", ...categories];
interface ExploreProps {
  items: Listing[];
  category: Category | "All";
  choose: (value: Category | "All") => void;
}
function Explore({ items, category, choose }: ExploreProps) {
  return (
    <>
      <nav aria-label="Categories" className="flex gap-1 overflow-auto">
        {kinds.map((kind) => (
          <button
            key={kind}
            className={filterButton}
            type="button"
            aria-pressed={kind === category}
            onClick={() => {
              choose(kind);
            }}
          >
            {kind}
          </button>
        ))}
      </nav>
      {items.length === 0
        ? noMatches
        : categories.map((kind) => {
            const group = items.filter((entry) => entry.category === kind);
            return group.length === 0 ? null : (
              <section key={kind} className="grid min-w-0 gap-3">
                <h2 className="text-lg font-semibold tracking-tight">
                  {kind === "Questions" ? "Question gallery" : kind}
                </h2>
                {kind === "Connectors" ? (
                  <ConnectorTiles items={group} />
                ) : (
                  <Rows items={group} library={false} />
                )}
              </section>
            );
          })}
    </>
  );
}

interface ViewProps {
  items: Listing[];
  library: boolean;
}
function Browse({ items, library }: ViewProps) {
  const [words, search] = useState("");
  const [category, choose] = useState<Category | "All">("All");
  const [filter, onFilter] = useState<LibraryFilter>("All in library");
  const [ready, setReady] = useState(false);
  const shown = items.filter(
    (item) =>
      (library ||
        (item.libraryOnly !== true && item.category !== "Apps" && item.category !== "Requests")) &&
      matchesListing(item, {
        text: words,
        ...(category === "All" ? {} : { category }),
        ...(library && ready ? { ready: true } : {}),
      }),
  );
  const controls = (
    <LibraryControls category={category} choose={choose} ready={ready} setReady={setReady} />
  );
  return (
    <>
      <div className="flex flex-wrap items-center gap-4">
        <h1 className="text-[28px] font-bold tracking-tight">Discover</h1>
        <Segmented
          choices={views}
          value={library ? "Library" : "Explore"}
          label="Discover view"
          look="view"
          onChange={(value) => {
            choose("All");
            navigate(discoverPath(undefined, value === "Library"));
          }}
        />
        <SearchBox
          label="Search skills, templates and more"
          words={words}
          onWords={search}
          className="w-full sm:ml-auto sm:w-72"
        />
        <NewItem category={category} items={items} />
        <Button variant="ghost" asChild>
          <Link href={contextPath()}>
            <BookOpen />
            Context
          </Link>
        </Button>
      </div>
      {library ? (
        <Library items={shown} filter={filter} onFilter={onFilter} controls={controls} />
      ) : (
        <Explore items={shown} category={category} choose={choose} />
      )}
    </>
  );
}

function PageContent({ library }: { library: boolean }): ReactNode {
  const load = useCurrent(catalogueApi.list);
  if (load.state === "loading") {
    return <p role="status">Opening Discover…</p>;
  }
  if (load.state === "failed") {
    return (
      <CardError message={load.message} onRetry={load.retry} heading="Couldn’t open Discover." />
    );
  }
  return <Browse items={load.value} library={library} />;
}

export function DiscoverPage(): ReactNode {
  usePageTitle("Discover");
  const query = new URLSearchParams(useSearch());
  const id = query.get("item");
  const library = query.get("view") === "library";
  const page = <PageContent library={library} />;
  return (
    <main className="mx-auto flex w-full min-w-0 max-w-[1152px] flex-col gap-6 px-4 pt-8 pb-16 sm:px-8">
      {id === null ? (
        page
      ) : (
        <ItemDetail key={id} id={id} back={discoverPath(undefined, library)}>
          {page}
        </ItemDetail>
      )}
    </main>
  );
}

function LibraryControls({
  category,
  choose,
  ready,
  setReady,
}: Omit<ExploreProps, "items"> & { ready: boolean; setReady: (ready: boolean) => void }) {
  return (
    <div className="flex items-center gap-3 text-xs">
      <select
        aria-label="Filter by type"
        value={category}
        className="rounded-control bg-sunken p-2"
        onChange={(event) => {
          choose(
            [...kinds, "Apps" as const, "Requests" as const].find(
              (value) => value === event.target.value,
            ) ?? "All",
          );
        }}
      >
        {[...kinds, "Apps", "Requests"].map((value) => (
          <option key={value} value={value}>
            {value === "All" ? "All types" : value}
          </option>
        ))}
      </select>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={ready}
          onChange={(event) => {
            setReady(event.target.checked);
          }}
        />{" "}
        Ready to use
      </label>
    </div>
  );
}
