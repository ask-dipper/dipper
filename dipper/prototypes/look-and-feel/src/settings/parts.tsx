import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Card } from "@/ui/primitives";

/** A settings page's heading: title, one plain line on what it's for, and an action on the right. */
export function PanelHeader({ title, intro, action }: { title: string; intro: string; action?: ReactNode }) {
  return (
    <header className="flex items-start justify-between gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-[22px] font-bold tracking-tight text-fg">{title}</h2>
        <p className="max-w-[560px] text-[13.5px] text-fg-2">{intro}</p>
      </div>
      {action}
    </header>
  );
}

/** A titled card of label-and-value rows. */
export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <Card className="flex flex-col">
      <header className="flex items-center justify-between border-b border-line px-5 py-3.5">
        <h3 className="text-[14px] font-semibold text-fg">{title}</h3>
        {aside}
      </header>
      <div className="divide-y divide-line">{children}</div>
    </Card>
  );
}

export function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-6 px-5 py-3.5">
      <div className="flex w-[220px] shrink-0 flex-col gap-0.5">
        <span className="text-[13.5px] font-medium text-fg">{label}</span>
        {hint && <span className="text-[12px] text-fg-3">{hint}</span>}
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-2 text-[13.5px] text-fg-2">{children}</div>
    </div>
  );
}

/** A small rounded label: a group, a role, or a status. */
export function Tag({ children, tone = "plain" }: { children: ReactNode; tone?: "plain" | "accent" | "warn" | "ok" }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium whitespace-nowrap [&_svg]:size-3",
        tone === "plain" && "bg-sunken text-fg-2",
        tone === "accent" && "bg-selected text-fg",
        tone === "warn" && "bg-[color-mix(in_srgb,var(--series-2)_18%,var(--card))] text-fg",
        tone === "ok" && "bg-[color-mix(in_srgb,var(--series-3)_18%,var(--card))] text-fg",
      )}
    >
      {children}
    </span>
  );
}

/** Two to four options, one picked: Light, Dark, System. */
export function Segmented({ options, value }: { options: string[]; value: string }) {
  return (
    <div className="inline-flex rounded-control bg-sunken p-0.5">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          aria-pressed={o === value}
          className={cn(
            "h-8 rounded-[calc(var(--radius-control)-2px)] px-3.5 text-[13px] font-medium",
            o === value ? "bg-card text-fg shadow-card" : "text-fg-2 hover:text-fg",
          )}
        >
          {o}
        </button>
      ))}
    </div>
  );
}
