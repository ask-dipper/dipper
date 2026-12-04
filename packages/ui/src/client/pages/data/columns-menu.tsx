// The Data page's Columns button, which says how many columns the cube has and opens the whole
// list: every metric, dimension, segment, and join, each a line that opens to what it means.
import { counted } from "../../data/format.ts";
import { Columns3Icon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import { Columns } from "./columns.tsx";

export function ColumnsMenu(props: ComponentProps<typeof Columns>): ReactNode {
  const count = props.cube.columns.length;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="shrink-0 gap-1.5 bg-hover">
          <Columns3Icon aria-hidden="true" />
          <span className="tabular-nums">{counted(count, "column")}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="flex max-h-[min(34rem,var(--radix-popover-content-available-height))] w-[25rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden p-0"
      >
        <Columns {...props} />
      </PopoverContent>
    </Popover>
  );
}
