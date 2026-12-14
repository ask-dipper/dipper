import type { ReactNode } from "react";
import { connectorKeyLabels, type Listing } from "@dipper/core/browser";
import { CircleHelp, KeyRound, Minus, PlugZap } from "lucide-react";
import { discoverPath } from "../../navigation/discover.ts";
import { Link } from "../../navigation/router.tsx";
import { ConnectorLogo } from "./connector-logo.tsx";

const groups = [
  { id: "active", title: "Loading sources", icon: PlugZap, tone: "text-good" },
  { id: "Set", title: "Key set, nothing loading", icon: KeyRound, tone: "text-info" },
  { id: "Missing", title: connectorKeyLabels.Missing, icon: Minus, tone: "text-fg-2" },
  { id: "Partial", title: connectorKeyLabels.Partial, icon: KeyRound, tone: "text-fg-2" },
  { id: "Unknown", title: connectorKeyLabels.Unknown, icon: CircleHelp, tone: "text-fg-2" },
] as const;

function groupOf({ connector }: Listing) {
  return connector && connector.active > 0 ? "active" : connector?.key;
}

function priority(item: Listing) {
  const group = groupOf(item);
  return group === undefined ? groups.length : groups.findIndex(({ id }) => id === group);
}

function Name({ item }: { item: Listing }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <ConnectorLogo id={item.id} />
      <span className="font-semibold wrap-anywhere">{item.title}</span>
      {item.saved && <span className="text-xs text-info">Saved</span>}
    </span>
  );
}

function SourceBar({ active, total }: { active: number; total: number }) {
  return (
    <span aria-hidden className="hidden h-2 w-20 gap-0.5 @sm:flex">
      {total > 20 ? (
        <span className="w-full overflow-hidden rounded-sm bg-line-strong">
          <span
            className="block h-full bg-good"
            style={{ width: `${String((100 * active) / total)}%` }}
          />
        </span>
      ) : (
        Array.from({ length: total }, (_, i) => (
          <span
            key={i}
            className={
              i < active ? "flex-1 rounded-sm bg-good" : "flex-1 rounded-sm bg-line-strong"
            }
          />
        ))
      )}
    </span>
  );
}

function Loading({ item }: { item: Listing }) {
  if (!item.connector) {
    return null;
  }
  const { active, total, key } = item.connector;
  return (
    <Link
      href={discoverPath(item.id)}
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b border-line-faint px-4 py-3 last:border-0 hover:bg-hover focus-visible:outline-offset-[-3px] @xl:grid-cols-[1fr_10rem_9rem]"
    >
      <Name item={item} />
      <span className="flex items-center gap-2 tabular-nums">
        <SourceBar active={active} total={total} />
        <span>
          {active} / {total}
        </span>
        <span className="sr-only">sources loading</span>
      </span>
      <span
        className={`flex items-center gap-1.5 text-xs @max-xl:col-span-2 @max-xl:pl-10 ${key === "Set" ? "text-info" : "text-fg-2"}`}
      >
        <KeyRound aria-hidden className="size-4" />
        {connectorKeyLabels[key]}
      </span>
    </Link>
  );
}

function Builder({ item }: { item: Listing }) {
  return (
    <Link
      href={discoverPath(item.id)}
      className="grid gap-2 rounded-card bg-card p-4 shadow-card hover:shadow-pop"
    >
      <Name item={item} />
      <span className="text-xs text-fg-2">
        {item.description} · {item.status}
      </span>
    </Link>
  );
}

export function ConnectorGroups({
  items,
  preview,
}: {
  items: Listing[];
  preview: boolean;
}): ReactNode {
  const visible = Map.groupBy(
    preview ? items.toSorted((a, b) => priority(a) - priority(b)).slice(0, 3) : items,
    groupOf,
  );
  return (
    <div className="@container grid min-w-0 gap-6 text-sm">
      {groups.map(({ id, title, icon: Icon, tone }) => {
        const rows = visible.get(id);
        if (!rows) {
          return null;
        }
        return (
          <section key={id}>
            <h3 className="mb-3 flex items-center gap-2 font-semibold">
              <Icon aria-hidden className={`size-4 ${tone}`} />
              {title}
              {!preview && ` · ${String(rows.length)}`}
            </h3>
            {id === "active" ? (
              <div className="overflow-hidden rounded-card bg-card shadow-card">
                {rows.map((item) => (
                  <Loading key={item.id} item={item} />
                ))}
              </div>
            ) : (
              <div className="grid gap-3 @md:grid-cols-2 @3xl:grid-cols-3">
                {rows.map((item) => (
                  <Link
                    key={item.id}
                    href={discoverPath(item.id)}
                    className="min-w-0 rounded-control bg-card p-3 shadow-card hover:shadow-pop"
                  >
                    <Name item={item} />
                    <span className="sr-only">{title}</span>
                  </Link>
                ))}
              </div>
            )}
          </section>
        );
      })}
      {visible.get(undefined)?.map((item) => (
        <Builder key={item.id} item={item} />
      ))}
    </div>
  );
}
