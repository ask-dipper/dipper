import { CircleAlert, CircleCheck, Clock } from "lucide-react";
import { type SourceHealth, sources } from "@/data/definitions";
import { TopBar } from "@/shell/TopBar";
import { Card } from "@/ui/primitives";

const icon = {
  ok: <CircleCheck className="size-5 text-good" />,
  late: <Clock className="size-5 text-[var(--series-2)]" />,
  broken: <CircleAlert className="size-5 text-bad" />,
};

function SourceRow({ s }: { s: SourceHealth }) {
  return (
    <li className="flex gap-4 px-5 py-4">
      <span className="pt-0.5">{icon[s.status]}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-[14.5px] font-semibold text-fg">{s.name}</span>
          <span className="text-[12.5px] text-fg-3">Last load: {s.lastLoad}</span>
        </div>
        <p className="text-[13px] text-fg-2">
          {s.what} · complete up to <span className="font-medium text-fg">{s.asOf}</span>
        </p>
        {s.problem && (
          <div className="mt-1.5 flex flex-col gap-0.5 rounded-control bg-sunken px-3.5 py-2.5 text-[13px]">
            <span className="text-fg">{s.problem.text}</span>
            <span className="text-fg-2">{s.problem.who}</span>
          </div>
        )}
      </div>
    </li>
  );
}

/** Can I trust these numbers right now? Plain status for everyone, only for sources behind apps they can see. */
export function DataHealthPage() {
  const problems = sources.filter((s) => s.status !== "ok");
  const ordered = [...problems, ...sources.filter((s) => s.status === "ok")];
  return (
    <div className="flex min-h-screen flex-col bg-page">
      <TopBar />
      <main className="mx-auto flex w-full max-w-[860px] flex-col gap-5 px-[var(--page-padding)] pt-8 pb-16">
        <header className="flex flex-col gap-1">
          <h1 className="text-[28px] font-bold tracking-tight text-fg">Data health</h1>
          <p className="text-[13.5px] text-fg-2">
            How current each source is. Every number in Dipper is complete up to the time shown here.
          </p>
        </header>
        <Card className="flex items-center gap-3 px-5 py-4">
          <CircleAlert className="size-5 shrink-0 text-[var(--series-2)]" />
          <p className="text-[14px] text-fg">
            <span className="font-semibold">{problems.length} of {sources.length} sources need attention.</span>{" "}
            <span className="text-fg-2">Ad spend and return on ad spend are behind until Meta Ads is reconnected.</span>
          </p>
        </Card>
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line">
            {ordered.map((s) => (
              <SourceRow key={s.name} s={s} />
            ))}
          </ul>
        </Card>
        <p className="text-[12.5px] text-fg-3">
          You see the sources behind apps you can open. Dipper checks each source after every load.
        </p>
      </main>
    </div>
  );
}
