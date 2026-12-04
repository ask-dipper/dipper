import { Archive, FolderOpen, LayoutGrid, Layers, Pin, Plus } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { archivedHubs, countsFor, liveHubs, type Scope } from "./model";

const same = (a: Scope, b: Scope) =>
  typeof a === "object" && typeof b === "object" ? a.hub === b.hub : a === b;

function Item({
  icon: Icon,
  label,
  count,
  pinned,
  current,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  count?: number;
  pinned?: boolean;
  current?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={current ? "page" : undefined}
      onClick={onClick}
      className={cn(
        "flex h-9 w-full items-center gap-2.5 rounded-control px-2.5 text-left text-[13.5px] transition-colors",
        current ? "bg-selected font-semibold text-fg" : "text-fg-2 hover:bg-hover hover:text-fg",
      )}
    >
      <Icon className="size-4 shrink-0 text-fg-3" />
      <span className="flex-1 truncate">{label}</span>
      {pinned && <Pin aria-label="Pinned" className="size-3.5 text-fg-3" />}
      {count !== undefined && <span className="text-[12px] font-normal text-fg-3 tabular-nums">{count}</span>}
    </button>
  );
}

/**
 * Left rail: every app, each hub, apps in no hub. Editors also get "New hub" (opens chat) and the
 * archive, where they can restore. An app in two hubs counts in both, but shows once under All apps.
 */
export function Rail({
  scope,
  onScope,
  editor,
  onNewHub,
}: {
  scope: Scope;
  onScope: (s: Scope) => void;
  editor: boolean;
  onNewHub: () => void;
}) {
  const archived = countsFor("archived").all + archivedHubs.length;
  return (
    <nav aria-label="Apps and hubs" className="flex flex-col gap-0.5">
      <Item icon={LayoutGrid} label="All apps" count={countsFor("all").all} current={scope === "all"} onClick={() => onScope("all")} />
      <Item icon={FolderOpen} label="Not in a hub" count={countsFor("none").all} current={scope === "none"} onClick={() => onScope("none")} />
      <p className="mt-5 mb-1 px-2.5 text-[12px] font-semibold text-fg-3">Hubs</p>
      {liveHubs.map((h) => (
        <Item
          key={h.id}
          icon={Layers}
          label={h.name}
          count={countsFor({ hub: h.id }).all}
          pinned={h.pinned}
          current={same(scope, { hub: h.id })}
          onClick={() => onScope({ hub: h.id })}
        />
      ))}
      {editor && <Item icon={Plus} label="New hub" onClick={onNewHub} />}
      {editor && (
        <div className="mt-5 border-t border-line pt-3">
          <Item icon={Archive} label="Archived" count={archived} current={scope === "archived"} onClick={() => onScope("archived")} />
        </div>
      )}
    </nav>
  );
}
