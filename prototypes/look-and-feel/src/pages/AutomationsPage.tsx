import { CircleAlert, CircleCheck, CirclePause, Ellipsis, Hash, Mail, MessageSquare, Plus } from "lucide-react";
import { useState } from "react";
import { ChatPanel } from "@/chat/ChatPanel";
import { type Automation, automations } from "@/data/workspace";
import { Button, Card, Pill } from "@/ui/primitives";
import { TopBar } from "@/shell/TopBar";

type Filter = "all" | "mine" | "channels" | "paused";
const filters: [Filter, string, (a: Automation) => boolean][] = [
  ["all", "All", () => true],
  ["mine", "Mine", (a) => Boolean(a.mine)],
  ["channels", "Channels", (a) => a.where.startsWith("#")],
  ["paused", "Paused", (a) => Boolean(a.paused)],
];

function Where({ where }: { where: string }) {
  const Icon = where.startsWith("#") ? Hash : where.startsWith("Email") ? Mail : MessageSquare;
  return (
    <span className="flex items-center gap-1.5 text-[13px] text-fg-2">
      <Icon className="size-3.5 text-fg-3" />
      {where.replace(/^#/, "")}
    </span>
  );
}

function Status({ a }: { a: Automation }) {
  if (a.paused)
    return (
      <span className="flex items-start gap-1.5 text-[12.5px] text-fg-2">
        <CirclePause className="mt-px size-3.5 shrink-0 text-fg-3" /> {a.paused}
      </span>
    );
  const Icon = a.ok ? CircleCheck : CircleAlert;
  return (
    <span className="flex items-start gap-1.5 text-[12.5px] text-fg-2">
      <Icon className={a.ok ? "mt-px size-3.5 shrink-0 text-[var(--series-3)]" : "mt-px size-3.5 shrink-0 text-[var(--series-2)]"} />
      {a.last}
    </span>
  );
}

function Row({ a }: { a: Automation }) {
  return (
    <li className="grid grid-cols-[minmax(0,1.5fr)_minmax(0,0.8fr)_minmax(0,1.3fr)_auto] items-center gap-5 px-5 py-3.5 hover:bg-hover">
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className={a.paused ? "text-[14px] font-semibold text-fg-2" : "text-[14px] font-semibold text-fg"}>{a.name}</span>
        <span className="truncate text-[12.5px] text-fg-3">
          {a.trigger} · {a.owner}
        </span>
      </span>
      <Where where={a.where} />
      <Status a={a} />
      <span className="flex items-center gap-1">
        <Button size="sm">{a.paused ? "Turn on" : "Run now"}</Button>
        <Button variant="ghost" size="iconSm" aria-label={`More for ${a.name}`}>
          <Ellipsis />
        </Button>
      </span>
    </li>
  );
}

/** Every automation the person can see: what triggers it, where it posts, and how its last run went. */
export function AutomationsPage({ filter: f = "all", chat = false }: { filter?: Filter; chat?: boolean }) {
  const [filter, setFilter] = useState<Filter>(f);
  const [open, setOpen] = useState(chat);
  const test = filters.find(([k]) => k === filter)?.[2] ?? (() => true);
  const shown = automations.filter(test);
  return (
    <div className="flex h-screen flex-col bg-page">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <main className="min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-[1100px] flex-col gap-5 px-[var(--page-padding)] pt-8 pb-16">
            <header className="flex items-center justify-between">
              <div className="flex flex-col gap-1">
                <h1 className="text-[28px] font-bold tracking-tight text-fg">Automations</h1>
                <p className="text-[13.5px] text-fg-2">Alerts and scheduled posts to Slack and email.</p>
              </div>
              <Button variant="primary" onClick={() => setOpen(true)}>
                <Plus /> New automation
              </Button>
            </header>
            <div className="flex flex-wrap gap-1.5">
              {filters.map(([key, label, t]) => (
                <Pill key={key} selected={filter === key} onClick={() => setFilter(key)}>
                  {label} <span className="font-normal text-fg-3 tabular-nums">{automations.filter(t).length}</span>
                </Pill>
              ))}
            </div>
            <Card className="overflow-hidden">
              <ul className="divide-y divide-line">
                {shown.map((a) => (
                  <Row key={a.id} a={a} />
                ))}
              </ul>
            </Card>
          </div>
        </main>
        {open && (
          <ChatPanel
            intro={{
              line: "What should I watch for?",
              hint: "Tell me what to send, when, and where. I'll show you a sample post before it goes live.",
              suggestions: ["Post Daily pulse to #sales at 8 AM on weekdays", "Message me if returns pass 8%", "Email the month-to-date vs budget every Monday"],
              placeholder: "Describe the automation…",
            }}
          />
        )}
      </div>
    </div>
  );
}
