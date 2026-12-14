import { categories, type Category, type Listing } from "@dipper/core/browser";
import { ArrowRight, ChevronRight, Circle, CircleCheck, Layers } from "lucide-react";
import { useId, type ReactNode } from "react";
import { Sparkline } from "../../components/sparkline.tsx";
import { discoverPath } from "../../navigation/discover.ts";
import { Link } from "../../navigation/router.tsx";
import { ConnectorGroups } from "./connector-groups.tsx";
import { ListingStatus, Rows, noMatches } from "./rows.tsx";
import { sampleFor } from "./template-sample.ts";

const link = "inline-flex items-center gap-1.5 text-sm font-medium text-info hover:underline";
const description = "mt-2 mb-4 block text-sm leading-6 text-fg-2 wrap-anywhere";

function Feature({ item }: { item: Listing }): ReactNode {
  const details = useId();
  if (!item.checklist) {
    return null;
  }
  const { started, steps } = item.checklist;
  const action =
    item.status === "Complete"
      ? "Review collection"
      : started !== undefined
        ? "Resume setup"
        : "Explore collection";
  return (
    <section>
      <h2 className="mb-3 flex flex-wrap items-center gap-2 text-lg font-semibold tracking-tight">
        <Layers aria-hidden className="size-5 text-info" />
        Featured collection
        <span className="text-xs font-medium tracking-normal text-fg-2">
          <ListingStatus item={item} />
        </span>
      </h2>
      <Link
        href={discoverPath(started ?? item.id)}
        aria-label={`${item.title} · ${item.status} · ${action}`}
        aria-describedby={details}
        className="grid w-full items-center gap-x-10 gap-y-5 rounded-card bg-card p-6 shadow-card hover:shadow-pop @3xl:grid-cols-[1.2fr_1fr] @3xl:px-8 @3xl:py-7"
      >
        <div className="min-w-0">
          <strong className="block text-xl font-semibold tracking-tight wrap-anywhere">
            {item.title}
          </strong>
          <span className={`${description} max-w-md`}>{item.description}</span>
          <span className={link}>
            {action}
            <ArrowRight aria-hidden className="size-4" />
          </span>
          {item.saved && <span className="ml-2 text-xs text-info">Saved</span>}
        </div>
        <ul id={details} className="grid min-w-0 gap-3 text-sm">
          {steps.map((step, index) => (
            <li key={index} className="flex items-center gap-3">
              {step.verified ? (
                <CircleCheck aria-hidden className="size-5 shrink-0 text-good" />
              ) : (
                <Circle aria-hidden className="size-5 shrink-0 text-line-strong" />
              )}
              <span className="min-w-0 font-medium wrap-anywhere">
                {step.title}
                <span className="sr-only">{step.verified ? " · Verified" : " · Not verified"}</span>
              </span>
              <span className="ml-auto shrink-0 text-xs text-fg-2">{step.category}</span>
            </li>
          ))}
        </ul>
      </Link>
    </section>
  );
}

function Chart({ id }: { id: string }): ReactNode {
  const { series, label, values } = sampleFor(id, 28);
  return (
    <div className="flex items-center gap-4 bg-selected/50 p-5">
      <div className="max-w-[65%] text-xs text-fg-2">
        <span>Sample · {label}</span>
        <strong className="mt-1 block text-xl font-semibold tracking-tight text-foreground">
          {values[0]}
        </strong>
      </div>
      <div className="min-w-0 flex-1">
        <Sparkline current={series} previous={[]} className="h-14" />
      </div>
    </div>
  );
}

function Shelf({ items, kind }: { items: Listing[]; kind: Category }): ReactNode {
  if (kind !== "App templates" && kind !== "Collections") {
    return <Rows items={items} library={false} />;
  }
  return (
    <div
      className={
        items.length === 2
          ? "grid gap-4 @3xl:grid-cols-2"
          : "grid gap-4 @2xl:grid-cols-2 @4xl:grid-cols-3"
      }
    >
      {items.map((item) => (
        <Link
          key={item.id}
          href={discoverPath(item.id)}
          className="flex min-w-0 flex-col overflow-hidden rounded-card bg-card shadow-card hover:shadow-pop"
        >
          {kind === "App templates" && <Chart id={item.id} />}
          <div className="flex flex-1 flex-col p-5">
            <strong className="font-semibold wrap-anywhere">{item.title}</strong>
            <span className={description}>{item.description}</span>
            <div className="mt-auto flex items-center justify-between gap-3 text-xs text-fg-2">
              <span className="min-w-0 wrap-anywhere">
                {item.author}
                {item.saved && <span className="text-info"> · Saved</span>}
              </span>
              <span className="flex shrink-0 items-center gap-1 font-medium">
                <ListingStatus item={item} />
                <ChevronRight aria-hidden className="size-4" />
              </span>
            </div>
          </div>
        </Link>
      ))}
    </div>
  );
}

function heading(kind: Category, more: boolean): string {
  if (more) {
    return "More collections";
  }
  return kind === "Questions" ? "Question gallery" : kind;
}

function featured(items: Listing[]): Listing | undefined {
  const collections = items.filter(
    (item) => item.category === "Collections" && item.checklist !== undefined,
  );
  return (
    collections.find(
      (item) => item.checklist?.started !== undefined && item.status !== "Complete",
    ) ?? collections[0]
  );
}

const order: readonly Category[] = [
  "App templates",
  "Questions",
  "Collections",
  ...categories.slice(3),
];
interface StorefrontProps {
  items: Listing[];
  browsing: boolean;
  showAll: (kind: Category) => void;
}
export function Storefront({ items, browsing, showAll }: StorefrontProps): ReactNode {
  if (items.length === 0) {
    return noMatches;
  }
  const first = browsing ? featured(items) : undefined;
  return (
    <div className="@container min-w-0 space-y-7">
      {first && <Feature item={first} />}
      {(browsing ? order : categories).map((kind) => {
        const group = items.filter((item) => item.category === kind && item !== first);
        if (!group.length) {
          return null;
        }
        const more = first !== undefined && kind === "Collections";
        return (
          <section key={kind}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold tracking-tight">{heading(kind, more)}</h2>
              {browsing && (more || group.length > 3) && (
                <button
                  className={link}
                  type="button"
                  onClick={() => {
                    showAll(kind);
                  }}
                >
                  See all {kind.toLowerCase()}
                  <ChevronRight aria-hidden className="size-4" />
                </button>
              )}
            </div>
            {kind === "Connectors" ? (
              <ConnectorGroups items={group} preview={browsing} />
            ) : (
              <Shelf kind={kind} items={browsing ? group.slice(0, 3) : group} />
            )}
          </section>
        );
      })}
    </div>
  );
}
