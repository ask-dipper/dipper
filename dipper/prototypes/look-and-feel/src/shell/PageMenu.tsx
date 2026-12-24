import { Archive, Ellipsis, Globe, Link2, Pencil, Pin, PinOff } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { cn } from "@/lib/utils";

export type Target = { kind: "app" | "hub"; name: string; pinned: boolean };

const content = "z-50 w-[240px] rounded-xl border border-line bg-popover p-1.5 text-popover-foreground shadow-pop";
const trigger =
  "flex size-9 items-center justify-center rounded-control text-fg-3 hover:bg-hover hover:text-fg data-[state=open]:bg-hover data-[state=open]:text-fg";

const item =
  "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] text-fg outline-none data-[highlighted]:bg-hover [&_svg]:size-4 [&_svg]:text-fg-3";

function Row({ icon: Icon, label, danger }: { icon: LucideIcon; label: string; danger?: boolean }) {
  return (
    <DropdownMenu.Item className={cn(item, danger && "text-destructive [&_svg]:text-destructive")}>
      <Icon />
      {label}
    </DropdownMenu.Item>
  );
}

/** Pins are per person; Rename and Archive are for editors. */
function Section({ kind, name, pinned, canEdit = true, label = true }: Target & { canEdit?: boolean; label?: boolean }) {
  return (
    <DropdownMenu.Group>
      {label && (
        <DropdownMenu.Label className="px-2.5 pt-1.5 pb-1 text-[11.5px] font-medium text-fg-3">
          {kind === "app" ? "App" : "Hub"} · <span className="text-fg-2">{name}</span>
        </DropdownMenu.Label>
      )}
      <Row icon={pinned ? PinOff : Pin} label={pinned ? "Unpin from Home" : "Pin to Home"} />
      <Row icon={Link2} label={kind === "app" ? "Copy link with filters" : "Copy link"} />
      {canEdit && <Row icon={Pencil} label="Rename…" />}
      {canEdit && <Row icon={Globe} label="Visibility…" />}
      {canEdit && <Row icon={Archive} label={`Archive ${kind}…`} danger />}
    </DropdownMenu.Group>
  );
}

/**
 * "⋯" beside the hub name: settings for the current app and its hub. Pins are per person; Rename
 * and Archive are for editors (shown here for everyone; see "Archive" in concept/apps.md).
 */
export function PageMenu({ app, hub, defaultOpen }: { app: Target; hub: Target; defaultOpen?: boolean }) {
  return (
    <DropdownMenu.Root defaultOpen={defaultOpen}>
      <DropdownMenu.Trigger
        aria-label={`Settings for ${app.name} and ${hub.name}`}
        className={trigger}
      >
        <Ellipsis className="size-[18px]" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={6}
          className={content}
        >
          <Section {...app} />
          <DropdownMenu.Separator className="mx-1 my-1 h-px bg-line" />
          <Section {...hub} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** "⋯" on one row of the Apps page: the same items for a single app or hub. */
export function ItemMenu({ target, canEdit, defaultOpen }: { target: Target; canEdit: boolean; defaultOpen?: boolean }) {
  return (
    <DropdownMenu.Root defaultOpen={defaultOpen}>
      <DropdownMenu.Trigger aria-label={`Settings for ${target.name}`} className={trigger}>
        <Ellipsis className="size-[18px]" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className={content}>
          <Section {...target} canEdit={canEdit} label={false} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
