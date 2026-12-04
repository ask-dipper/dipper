import { Activity, BookOpen, LogOut, Settings, Workflow } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { person } from "@/data/sample";
import { Avatar } from "@/ui/primitives";

const item =
  "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] text-fg outline-none data-[highlighted]:bg-hover [&_svg]:size-4 [&_svg]:text-fg-3";

function Item({ icon: Icon, label, href }: { icon: LucideIcon; label: string; href: string }) {
  return (
    <DropdownMenu.Item asChild className={item}>
      <a href={href}>
        <Icon />
        {label}
      </a>
    </DropdownMenu.Item>
  );
}

/** The avatar: who you are, Settings, and the pages that aren't apps (automations, data health, metrics). */
export function AccountMenu({ defaultOpen }: { defaultOpen?: boolean }) {
  return (
    <DropdownMenu.Root defaultOpen={defaultOpen}>
      <DropdownMenu.Trigger aria-label={`Account: ${person.name}`} className="ml-1 rounded-full">
        <Avatar initials={person.initials} size={34} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={8}
          className="z-50 w-[240px] rounded-xl border border-line bg-popover p-1.5 text-popover-foreground shadow-pop"
        >
          <div className="px-2.5 pt-1.5 pb-2">
            <p className="text-[13.5px] font-semibold text-fg">{person.name}</p>
            <p className="text-[12px] text-fg-3">{person.email}</p>
          </div>
          <DropdownMenu.Separator className="mx-1 my-1 h-px bg-line" />
          <Item icon={Workflow} label="Automations" href="#automations" />
          <Item icon={Activity} label="Data health" href="#data-health" />
          <Item icon={BookOpen} label="Metrics" href="#metrics" />
          <DropdownMenu.Separator className="mx-1 my-1 h-px bg-line" />
          <Item icon={Settings} label="Settings" href="#settings" />
          <Item icon={LogOut} label="Sign out" href="#sign-out" />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
