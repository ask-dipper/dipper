import { ContextMenu } from "radix-ui";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { MENU, MENU_ITEM } from "../../components/more-menu.tsx";

export function MenuItem({
  icon: Icon,
  onSelect,
  children,
}: {
  readonly icon: LucideIcon;
  readonly onSelect: () => void;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <ContextMenu.Item
      onSelect={onSelect}
      className={cn(
        MENU_ITEM,
        "flex cursor-default items-center outline-none data-highlighted:bg-hover [&_svg]:size-4 [&_svg]:text-fg-3",
      )}
    >
      <Icon aria-hidden="true" />
      {children}
    </ContextMenu.Item>
  );
}

export function RightClick({
  menu,
  children,
}: {
  readonly menu: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          data-no-drop="menu"
          className={cn(MENU, "z-50 border bg-popover text-popover-foreground")}
        >
          {menu}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
