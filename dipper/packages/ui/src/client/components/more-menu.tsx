import { EllipsisIcon } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";

import { cn } from "../../vendor/shadcn/utils.ts";

export const MENU = "w-60 rounded-(--theme-radius-control) p-1.5 shadow-pop";

/** The look of one item in a menu. */
export const MENU_ITEM = "gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px]";

interface MoreMenuProps {
  readonly label: string;
  readonly align?: "start" | "end";
  readonly className?: string;
  readonly menuClassName?: string;
  readonly triggerRef?: RefObject<HTMLButtonElement | null> | undefined;
  readonly onCloseAutoFocus?: (event: Event) => void;
  readonly children: ReactNode;
}

/** An ellipsis that opens the actions on a page or row. */
export function MoreMenu({
  label,
  align = "end",
  className,
  menuClassName,
  triggerRef,
  onCloseAutoFocus,
  children,
}: MoreMenuProps): ReactNode {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        ref={triggerRef ?? null}
        aria-label={label}
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-control text-fg-3 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring data-[state=open]:bg-hover data-[state=open]:text-foreground",
          className,
        )}
      >
        <EllipsisIcon aria-hidden="true" className="size-[18px]" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        sideOffset={6}
        className={cn(MENU, menuClassName)}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
