import { MessageSquare, Pencil, Search } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { entities, type MetricDef, metricDefs } from "@/data/definitions";
import { MetricIcon } from "@/library/MetricIcon";
import { TopBar } from "@/shell/TopBar";
import { Button, Card, Pill } from "@/ui/primitives";
import { Tag } from "@/settings/parts";

const areas = ["All", "Sales", "Customers", "Marketing", "Operations"] as const;
type Area = (typeof areas)[number];

function Detail({ m, admin }: { m: MetricDef; admin: boolean }) {
  return (
    <Card className="sticky top-6 flex flex-col gap-4 p-5">
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <MetricIcon name={m.icon} size={44} />
          <h2 className="text-[20px] font-bold tracking-tight text-fg">{m.title}</h2>
        </div>
        <p className="text-[14px] text-fg-2">{m.description}</p>
      </div>
      <dl className="grid grid-cols-[96px_1fr] gap-x-4 gap-y-3 text-[13px]">
        <dt className="text-fg-3">Also called</dt>
        <dd className="flex flex-wrap gap-1">
          {m.aliases.map((a) => (
            <Tag key={a}>{a}</Tag>
          ))}
        </dd>
        <dt className="text-fg-3">Direction</dt>
        <dd className="text-fg">{m.better}</dd>
        <dt className="text-fg-3">Split by</dt>
        <dd className="text-fg">{m.splitBy.join(", ")}</dd>
        {m.targets && (
          <>
            <dt className="text-fg-3">Targets</dt>
            <dd className="text-fg">{m.targets.join(", ")}</dd>
          </>
        )}
        <dt className="text-fg-3">Used in</dt>
        <dd className="text-fg">{m.apps.join(", ")}</dd>
      </dl>
      <div className="flex gap-2 border-t border-line pt-4">
        <Button variant="primary" size="sm">
          <MessageSquare /> Ask about this
        </Button>
        {admin && (
          <Button size="sm">
            <Pencil /> Edit wording
          </Button>
        )}
      </div>
    </Card>
  );
}

function MetricRow({ m, selected, onPick }: { m: MetricDef; selected: boolean; onPick: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onPick}
        aria-current={selected ? "true" : undefined}
        className={cn("flex w-full items-center gap-3.5 px-5 py-3 text-left", selected ? "bg-selected" : "hover:bg-hover")}
      >
        <MetricIcon name={m.icon} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[14px] font-semibold text-fg">{m.title}</span>
          <span className="truncate text-[12.5px] text-fg-2">{m.description}</span>
        </span>
      </button>
    </li>
  );
}

/** A reference for what each number means. Definitions only, no live values, so it loads without queries. */
export function MetricsPage({ admin = true, metric = "net_revenue" }: { admin?: boolean; metric?: string }) {
  const [area, setArea] = useState<Area>("All");
  const [picked, setPicked] = useState(metric);
  const shown = metricDefs.filter((m) => area === "All" || m.area === area);
  const current = metricDefs.find((m) => m.id === picked) ?? metricDefs[0];
  return (
    <div className="flex min-h-screen flex-col bg-page">
      <TopBar />
      <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-[var(--page-padding)] pt-8 pb-16">
        <header className="flex flex-col gap-1">
          <h1 className="text-[28px] font-bold tracking-tight text-fg">Metrics</h1>
          <p className="text-[13.5px] text-fg-2">What each number means, what it can be split by, and where it's used.</p>
        </header>
        <div className="flex items-center gap-3">
          <label className="flex h-9 w-[280px] items-center gap-2 rounded-control border border-line bg-card px-3 text-fg-3">
            <Search className="size-4" />
            <input placeholder="Search metrics" className="flex-1 bg-transparent text-[13.5px] text-fg outline-none placeholder:text-fg-3" />
          </label>
          <div className="flex gap-1.5">
            {areas.map((a) => (
              <Pill key={a} selected={area === a} onClick={() => setArea(a)}>
                {a}
              </Pill>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_420px] items-start gap-6">
          <div className="flex flex-col gap-5">
            <Card className="overflow-hidden">
              <ul className="divide-y divide-line">
                {shown.map((m) => (
                  <MetricRow key={m.id} m={m} selected={m.id === current.id} onPick={() => setPicked(m.id)} />
                ))}
              </ul>
            </Card>
            <section className="flex flex-col gap-2">
              <h2 className="px-1 text-[13px] font-semibold text-fg-2">Not tracked yet</h2>
              <Card className="overflow-hidden">
                <ul className="divide-y divide-line">
                  {entities.map((e) => (
                    <li key={e.title} className="flex flex-col gap-0.5 px-5 py-3">
                      <span className="text-[14px] font-medium text-fg-2">{e.title}</span>
                      <span className="text-[12.5px] text-fg-3">
                        {e.description} Also called {e.aliases.join(", ")}.
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            </section>
          </div>
          <Detail m={current} admin={admin} />
        </div>
      </main>
    </div>
  );
}
