import { Layers, LayoutDashboard, Lock, Pin } from "lucide-react";
import type { LibraryApp, LibraryHub } from "@/data/library";
import { ItemMenu } from "@/shell/PageMenu";
import { Button, Card } from "@/ui/primitives";
import type { QuickFilter } from "./model";

function Tile({ hub }: { hub?: boolean }) {
  const Icon = hub ? Layers : LayoutDashboard;
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-control bg-sunken text-fg-2">
      <Icon className="size-[18px]" />
    </span>
  );
}

function DraftBadge({ draft }: { draft: NonNullable<LibraryApp["draft"]> }) {
  return (
    <span className="rounded-full border border-line px-2 py-px text-[11.5px] font-medium text-fg-2">
      {draft === "new" ? "Draft, not published" : "Your edits, not published"}
    </span>
  );
}

/** Restricted apps show a lock and their groups; a new app names none, so only its author sees it.
 * Workspace apps (everyone) show nothing, since most apps are. */
function Visibility({ groups }: { groups?: string[] }) {
  return (
    <span className="flex w-[104px] shrink-0 items-center gap-1.5 text-[12.5px] text-fg-3">
      {groups && <Lock aria-label="Restricted to" className="size-3.5 shrink-0" />}
      {groups && <span className="truncate">{groups.length ? groups.join(", ") : "Only you"}</span>}
    </span>
  );
}

/** One app: name, description, and who changed it last. Under Recently opened, when Sam opened it. */
function AppRow({ app, filter, editor }: { app: LibraryApp; filter: QuickFilter; editor: boolean }) {
  const when = filter === "recent" && app.opened ? app.opened[1] : `Updated ${app.updated} by ${app.by}`;
  return (
    <li className="flex items-center gap-3.5 px-4 py-3 hover:bg-hover">
      <Tile />
      <a href={`#${app.id}`} className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2 text-[14px] font-semibold text-fg">
          {app.title}
          {app.pinned && <Pin aria-label="Pinned to Home" className="size-3.5 text-fg-3" />}
          {filter === "drafts" && app.draft && <DraftBadge draft={app.draft} />}
        </span>
        <span className="truncate text-[13px] text-fg-2">{app.description}</span>
      </a>
      <Visibility groups={app.groups} />
      <span className="w-[230px] shrink-0 text-right text-[12.5px] text-fg-3">{when}</span>
      <ItemMenu target={{ kind: "app", name: app.title, pinned: Boolean(app.pinned) }} canEdit={editor} />
    </li>
  );
}

/** Archived apps and hubs, for editors. Links to them say "This app was archived". */
function ArchivedRow({ title, note, hub }: { title: string; note: string; hub?: boolean }) {
  return (
    <li className="flex items-center gap-3.5 px-4 py-3">
      <Tile hub={hub} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[14px] font-semibold text-fg-2">
          {title} <span className="font-normal text-fg-3">{hub ? "· Hub" : ""}</span>
        </span>
        <span className="text-[13px] text-fg-3">{note}</span>
      </span>
      <Button size="sm">Restore</Button>
    </li>
  );
}

export function AppList({ apps, filter, editor }: { apps: LibraryApp[]; filter: QuickFilter; editor: boolean }) {
  return (
    <Card className="overflow-hidden">
      <ul className="divide-y divide-line">
        {apps.map((a) => (
          <AppRow key={a.id} app={a} filter={filter} editor={editor} />
        ))}
      </ul>
    </Card>
  );
}

export function ArchivedList({ apps, hubs }: { apps: LibraryApp[]; hubs: LibraryHub[] }) {
  return (
    <Card className="overflow-hidden">
      <ul className="divide-y divide-line">
        {hubs.map((h) => (
          <ArchivedRow key={h.id} title={h.name} note={h.archived ?? ""} hub />
        ))}
        {apps.map((a) => (
          <ArchivedRow key={a.id} title={a.title} note={a.archived ?? ""} />
        ))}
      </ul>
    </Card>
  );
}

export function Empty({ children }: { children: string }) {
  return (
    <Card className="flex h-40 items-center justify-center px-6 text-center text-[13.5px] text-fg-2">{children}</Card>
  );
}

/** Picked hub: what it is, how to open it, and its settings. Its apps follow in tab order. */
export function HubHeader({ hub, count, editor }: { hub: LibraryHub; count: number; editor: boolean }) {
  return (
    <Card className="flex items-center gap-4 p-5">
      <Tile hub />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <h2 className="text-[20px] font-bold tracking-tight text-fg">{hub.name}</h2>
        <p className="text-[13.5px] text-fg-2">{hub.description}</p>
        <p className="text-[12.5px] text-fg-3">
          {count} apps{hub.pinned ? " · Pinned to Home" : ""}
        </p>
      </div>
      <a href={`#hub-${hub.id}`} className="inline-flex h-9 items-center rounded-control bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:opacity-90">
        Open hub
      </a>
      <ItemMenu target={{ kind: "hub", name: hub.name, pinned: Boolean(hub.pinned) }} canEdit={editor} />
    </Card>
  );
}
