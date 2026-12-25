// The sort above the Apps page's list (concept/interface.md, "Apps page"): a button that names the
// order the list is in, and a menu of the orders to pick from.
import { ArrowUpDownIcon, ChevronDownIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { MENU } from "../components/more-menu.tsx";
import type { Order } from "./view.ts";

/** The orders, in pairs the menu divides: by last update, by creation, and by name. */
const PAIRS: readonly (readonly (readonly [Order, string])[])[] = [
  [
    ["updated-desc", "Last updated: newest first"],
    ["updated-asc", "Last updated: oldest first"],
  ],
  [
    ["created-desc", "Created: newest first"],
    ["created-asc", "Created: oldest first"],
  ],
  [
    ["title-asc", "Name: A–Z"],
    ["title-desc", "Name: Z–A"],
  ],
];

/** Recently opened's own order, which no other filter has. */
const OPENED: readonly (readonly [Order, string])[] = [["opened", "Last opened: newest first"]];

interface SortMenuProps {
  /** The order the list is in. */
  readonly order: Order;
  /** Whether the list is Recently opened, which can also sort by last opened. */
  readonly opened: boolean;
  readonly onPick: (order: Order) => void;
}

export function SortMenu({ order, opened, onPick }: SortMenuProps): ReactNode {
  const pairs = opened ? [OPENED, ...PAIRS] : PAIRS;
  const choices = pairs.flat();
  const current = choices.find(([known]) => known === order)?.[1] ?? "";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Sort: ${current}`}
        className="inline-flex h-8 items-center gap-1.5 rounded-full border bg-card px-3 text-label font-medium whitespace-nowrap text-fg-2 hover:bg-hover hover:text-foreground data-[state=open]:bg-hover data-[state=open]:text-foreground"
      >
        <ArrowUpDownIcon aria-hidden="true" className="size-3.5 text-fg-3" />
        <span className="font-normal text-fg-3">Sort</span>
        {current}
        <ChevronDownIcon aria-hidden="true" className="size-3.5 text-fg-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className={MENU}>
        <DropdownMenuRadioGroup
          aria-label="Sort"
          value={order}
          onValueChange={(value) => {
            const picked = choices.find(([known]) => known === value)?.[0];
            if (picked !== undefined) {
              onPick(picked);
            }
          }}
        >
          {pairs.map((pair, index) => (
            <Fragment key={pair[0]?.[0]}>
              {index === 0 ? null : <DropdownMenuSeparator />}
              {pair.map(([choice, label]) => (
                <DropdownMenuRadioItem
                  key={choice}
                  value={choice}
                  className="rounded-control px-2.5 py-1.5 pr-8 text-label"
                >
                  {label}
                </DropdownMenuRadioItem>
              ))}
            </Fragment>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
