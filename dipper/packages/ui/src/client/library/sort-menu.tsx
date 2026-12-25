// The sort above the Apps page's list (concept/interface.md, "Apps page"): a button that names the
// order the list is in, and a menu of the orders to pick from.
import { ArrowUpDownIcon, ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { MENU } from "../components/more-menu.tsx";
import { SORTS, type Sort } from "./view.ts";

interface SortMenuProps {
  readonly sort?: Sort | undefined;
  readonly onPick: (sort: Sort) => void;
}

export function SortMenu({ sort = SORTS[0], onPick }: SortMenuProps): ReactNode {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Sort: ${sort.label}`}
        className="inline-flex h-8 items-center gap-1.5 rounded-full border bg-card px-3 text-label font-medium whitespace-nowrap text-fg-2 hover:bg-hover hover:text-foreground data-[state=open]:bg-hover data-[state=open]:text-foreground"
      >
        <ArrowUpDownIcon aria-hidden="true" className="size-3.5 text-fg-3" />
        <span className="font-normal text-fg-3">Sort</span>
        {sort.label}
        <ChevronDownIcon aria-hidden="true" className="size-3.5 text-fg-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className={MENU}>
        <DropdownMenuRadioGroup
          aria-label="Sort"
          value={sort.id}
          onValueChange={(value) => {
            const picked = SORTS.find((choice) => choice.id === value);
            if (picked !== undefined) {
              onPick(picked);
            }
          }}
        >
          {SORTS.map(({ id, label }) => (
            <DropdownMenuRadioItem
              key={id}
              value={id}
              className="rounded-control px-2.5 py-1.5 pr-8 text-label"
            >
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
