// The small icon before a column's name on the Data page, which says what kind of value it holds.
import {
  CalendarIcon,
  HashIcon,
  ListFilterIcon,
  SigmaIcon,
  ToggleLeftIcon,
  TypeIcon as TextIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";

const ICONS = {
  number: HashIcon,
  time: CalendarIcon,
  boolean: ToggleLeftIcon,
  metric: SigmaIcon,
  // A segment keeps rows, as Filter does, so it wears Filter's icon.
  segment: ListFilterIcon,
} as const;

const KINDS: readonly (readonly [RegExp, string])[] = [
  [/bool/i, "boolean"],
  [/date|time/i, "time"],
  [/int|num|dec|float|double|real/i, "number"],
];

/** The icon for a warehouse type such as bigint or timestamp. Any other reads as text. */
export function kindOfWarehouseType(type: string | undefined): string {
  return KINDS.find(([pattern]) => pattern.test(type ?? ""))?.[1] ?? "string";
}

const isKnown = (type: string): type is keyof typeof ICONS => type in ICONS;

/** The icon a column shows: a metric's own, or its type's for a dimension. */
export const iconOf = (column: { kind: string; type: string }): string =>
  column.kind === "metric" ? "metric" : column.type;

/** The icon for a column of this type, or for a metric. Any type Dipper doesn't know reads as text. */
export function TypeIcon({ type, className }: { type: string; className?: string }): ReactNode {
  const Icon = isKnown(type) ? ICONS[type] : TextIcon;
  return <Icon aria-hidden="true" className={cn("size-3.5 shrink-0 text-fg-3", className)} />;
}
