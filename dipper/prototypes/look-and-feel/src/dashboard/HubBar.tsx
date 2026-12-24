import type { ReactNode } from "react";
import { hub, period } from "@/data/sample";
import { cn } from "@/lib/utils";

type App = { id: string; title: string };

/**
 * Gray rounded buttons for the hub's apps, straight on the page, then a white filter bar below.
 * The current app's button is filled dark. Only hubs show buttons; a lone app has none. Buttons
 * wrap onto more lines in a hub with many apps.
 */
export function HubBar({
  active = "daily-pulse",
  apps = hub.apps,
  filters,
}: {
  active?: string;
  apps?: App[];
  filters: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3">
      <nav aria-label={`${hub.name} hub`} className="flex flex-wrap items-center gap-1.5">
        {apps.map((a) => {
          const current = a.id === active;
          return (
            <a
              key={a.id}
              href={`#${a.id}`}
              aria-current={current ? "page" : undefined}
              className={cn(
                "flex h-9 items-center rounded-control border px-3.5 text-[14px] whitespace-nowrap transition-colors",
                current
                  ? "border-transparent bg-fg font-semibold text-page"
                  : "border-transparent bg-sunken font-medium text-fg-2 hover:bg-line hover:text-fg",
              )}
            >
              {a.title}
            </a>
          );
        })}
      </nav>
      <div className="flex flex-wrap items-center gap-2 rounded-card border border-line bg-card p-3 shadow-card">
        {filters}
        <span className="ml-auto pl-2">
          <Freshness />
        </span>
      </div>
    </div>
  );
}

/** "As of 6:00 AM": how fresh the data is, linking to the Data health page. */
export function Freshness() {
  return (
    <a href="#data-health" className="text-[12.5px] text-fg-3 underline-offset-2 hover:text-fg hover:underline">
      As of {period.asOf}
    </a>
  );
}
