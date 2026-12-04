import { ArrowUp, LayoutGrid, MessageCircle } from "lucide-react";
import { AskBox } from "@/chat/AskBox";
import { comparisons } from "@/dashboard/Filters";
import { KpiTile } from "@/dashboard/KpiTile";
import { hub, kpis, otherHubs, person } from "@/data/sample";
import { TopBar } from "@/shell/TopBar";
import { Button, Card, CardTitle } from "@/ui/primitives";

const recentChats = [
  ["Which products are driving returns?", "Daily pulse · 6:04 AM"],
  ["How did last week compare?", "Daily pulse · 6:02 AM"],
  ["Wholesale margin by account, Q3", "Contribution margin · Yesterday"],
];

/** Home: a warm greeting, one ask box, the numbers that matter, and the way back to work. */
export function HomePage() {
  return (
    <div className="flex min-h-screen flex-col bg-page">
      <TopBar page="home" />
      <main className="mx-auto flex w-full max-w-[1120px] flex-col gap-8 px-6 pt-12 pb-16">
        <section className="flex flex-col items-center gap-5 text-center">
          <p className="text-[13px] font-medium text-fg-3">Friday, November 6</p>
          <h1 className="text-[32px] font-bold tracking-tight text-fg">Good morning, {person.name.split(" ")[0]}</h1>
          <AskBox
            className="w-full max-w-[640px] pl-5 text-left text-[15px]"
            placeholder="Ask about sales, returns, or anything in your apps…"
            action={(send, empty) => (
              <Button variant="brand" size="round" aria-label="Ask" onClick={send} disabled={empty}>
                <ArrowUp className="size-5!" strokeWidth={2.5} />
              </Button>
            )}
          />
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="text-[13px] font-semibold text-fg-2">
            Last 8 completed weeks <span className="font-normal text-fg-3">· vs previous period</span>
          </h2>
          <div className="grid grid-cols-4 gap-[var(--tile-gap)]">
            {kpis.map((k) => (
              <KpiTile key={k.metric.id} kpi={k} previousRange={comparisons[0][2]} sparkline />
            ))}
          </div>
        </section>

        <div className="grid grid-cols-2 gap-[var(--tile-gap)]">
          <Card className="flex flex-col gap-3 p-5">
            <CardTitle>Your apps</CardTitle>
            <ul className="grid grid-cols-2 gap-2">
              {hub.apps.map((a) => (
                <li key={a.id}>
                  <a href="#app" className="flex items-center gap-3 rounded-control border border-line px-3 py-2.5 hover:bg-hover">
                    <LayoutGrid className="size-4 text-fg-3" />
                    <span className="flex flex-col">
                      <span className="text-[13.5px] font-medium text-fg">{a.title}</span>
                      <span className="text-[12px] text-fg-3">{hub.name}</span>
                    </span>
                  </a>
                </li>
              ))}
              <li>
                <a href="#apps" className="flex h-full items-center rounded-control px-3 py-2.5 text-[13px] text-fg-2 hover:bg-hover">
                  {otherHubs.length - 1} more hubs: {otherHubs.slice(1).join(", ")}
                </a>
              </li>
            </ul>
          </Card>
          <Card className="flex flex-col gap-3 p-5">
            <CardTitle>Recent conversations</CardTitle>
            <ul className="flex flex-col">
              {recentChats.map(([q, where]) => (
                <li key={q}>
                  <a href="#chat" className="flex items-center gap-3 rounded-control px-2 py-2 hover:bg-hover">
                    <MessageCircle className="size-4 text-fg-3" />
                    <span className="flex-1 truncate text-[13.5px] text-fg">{q}</span>
                    <span className="text-[12px] text-fg-3">{where}</span>
                  </a>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </main>
    </div>
  );
}
