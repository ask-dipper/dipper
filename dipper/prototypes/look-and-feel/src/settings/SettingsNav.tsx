import { cn } from "@/lib/utils";
import { accountSections, type SectionId, type SectionInfo, workspaceSections } from "./sections";

function Group({ title, items, current, onPick, badges }: { title: string; items: SectionInfo[]; current: SectionId; onPick: (id: SectionId) => void; badges: Partial<Record<SectionId, number>> }) {
  return (
    <div className="flex flex-col gap-0.5">
      <p className="mb-1 px-2.5 text-[12px] font-semibold text-fg-3">{title}</p>
      {items.map(([id, label, Icon]) => (
        <button
          key={id}
          type="button"
          aria-current={id === current ? "page" : undefined}
          onClick={() => onPick(id)}
          className={cn(
            "flex h-9 items-center gap-2.5 rounded-control px-2.5 text-left text-[13.5px] transition-colors",
            id === current ? "bg-selected font-semibold text-fg" : "text-fg-2 hover:bg-hover hover:text-fg",
          )}
        >
          <Icon className="size-4 shrink-0 text-fg-3" />
          <span className="flex-1">{label}</span>
          {badges[id] ? <span className="rounded-full bg-brand px-1.5 text-[11px] font-semibold text-brand-foreground">{badges[id]}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** Two halves: Your account for everyone, Workspace for admins. */
export function SettingsNav({ current, onPick, admin, approvals }: { current: SectionId; onPick: (id: SectionId) => void; admin: boolean; approvals: number }) {
  return (
    <nav aria-label="Settings" className="flex flex-col gap-6">
      <Group title="Your account" items={accountSections} current={current} onPick={onPick} badges={{}} />
      {admin && <Group title="Workspace · admins" items={workspaceSections} current={current} onPick={onPick} badges={{ approvals }} />}
    </nav>
  );
}
