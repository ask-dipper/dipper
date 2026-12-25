import { MAX_SHEETS } from "@dipper/core/browser";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronDownIcon,
  CopyIcon,
  LockKeyholeIcon,
  LockKeyholeOpenIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import type { ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { MENU, MENU_ITEM } from "../components/more-menu.tsx";
import { copyName, type SheetTab, type Manage } from "./structure.ts";

interface TabMenuProps {
  readonly tab: SheetTab;
  readonly tabs: readonly SheetTab[];
  readonly active: boolean;
  readonly open: boolean;
  readonly toggle: (open: boolean) => void;
  readonly rename: () => void;
  readonly remove: () => void;
  readonly run: (op: Parameters<Manage>[0]) => void;
}

function Naming({ tab, tabs, rename, run }: TabMenuProps) {
  const sheetId = tab.id;
  const ordinary = (tab.kind ?? "sheet") === "sheet";
  return (
    <>
      <DropdownMenuItem className={MENU_ITEM} onSelect={rename}>
        <PencilIcon />
        Rename…
      </DropdownMenuItem>
      {ordinary ? (
        <DropdownMenuItem
          className={MENU_ITEM}
          disabled={tabs.length >= MAX_SHEETS}
          onSelect={() => {
            run({
              op: "duplicateSheet",
              sheetId,
              id: `sheet-${crypto.randomUUID()}`,
              name: copyName(tabs, tab.name),
            });
          }}
        >
          <CopyIcon />
          Duplicate
        </DropdownMenuItem>
      ) : null}
    </>
  );
}
function Moving({ tab, tabs, run }: TabMenuProps) {
  const index = tabs.indexOf(tab);
  const sheetId = tab.id;
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        className={MENU_ITEM}
        disabled={index === 0}
        onSelect={() => {
          run({ op: "moveSheet", sheetId, position: index });
        }}
      >
        <ArrowLeftIcon />
        Move left
      </DropdownMenuItem>
      <DropdownMenuItem
        className={MENU_ITEM}
        disabled={index === tabs.length - 1}
        onSelect={() => {
          run({ op: "moveSheet", sheetId, position: index + 2 });
        }}
      >
        <ArrowRightIcon />
        Move right
      </DropdownMenuItem>
    </>
  );
}
function Protection({ tab, tabs, run, remove }: TabMenuProps) {
  const ordinary = (tab.kind ?? "sheet") === "sheet";
  const locked = tab.locked === true;
  const sheetId = tab.id;
  return (
    <>
      {ordinary ? (
        <DropdownMenuItem
          className={MENU_ITEM}
          onSelect={() => {
            run({ op: "lockSheet", sheetId, locked: !locked });
          }}
        >
          {locked ? <LockKeyholeOpenIcon /> : <LockKeyholeIcon />}
          {locked ? "Unlock sheet" : "Lock sheet"}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuSeparator />
      <DropdownMenuItem
        className={MENU_ITEM}
        variant="destructive"
        disabled={locked || tabs.length <= 1}
        onSelect={remove}
      >
        <Trash2Icon />
        Delete sheet…
      </DropdownMenuItem>
    </>
  );
}
export function TabMenu(props: TabMenuProps): ReactNode {
  const { tab, open, toggle, active } = props;
  return (
    <DropdownMenu open={open} onOpenChange={toggle} modal={false}>
      {active ? (
        <DropdownMenuTrigger
          aria-label={`Sheet menu for ${tab.name}`}
          onContextMenu={(event) => {
            event.preventDefault();
            toggle(true);
          }}
          className="flex h-10 w-7 items-center justify-center text-fg-2 outline-offset-[-3px] hover:bg-hover hover:text-foreground data-[state=open]:bg-hover"
        >
          <ChevronDownIcon className="size-3.5" aria-hidden="true" />
        </DropdownMenuTrigger>
      ) : (
        <DropdownMenuTrigger asChild>
          <span tabIndex={-1} aria-hidden="true" className="pointer-events-none absolute inset-0" />
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={4}
        className={cn(MENU, "w-52")}
        aria-label={tab.name}
      >
        <DropdownMenuLabel className="truncate px-2.5 text-caption font-normal text-fg-2">
          {tab.name}
        </DropdownMenuLabel>
        <Naming {...props} />
        <Moving {...props} />
        <Protection {...props} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
