// A component's columns or measures in its Edit menu (concept/apps.md#hand-edits): one row each,
// by the name the component shows it by, with a mark for its kind of value and a short summary of
// what it sets. A row opens in place to every setting the field takes, one row at a time.
import type { Component, DatasetResult } from "@dipper/core/browser";
import {
  CalendarIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  DollarSignIcon,
  HashIcon,
  PercentIcon,
  TypeIcon,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { SendOp } from "../../data/app-edit.ts";
import { FieldDetail } from "./field-detail.tsx";
import { kindOf, shownName, summaryOf, type Kind } from "./field-summary.ts";
import type { ShownField } from "./fields.ts";
import type { SayOf } from "@dipper/wording";
import type { COMPONENTS } from "../../wording/components.ts";

const MARKS: Readonly<Record<Kind, LucideIcon>> = {
  currency: DollarSignIcon,
  percent: PercentIcon,
  number: HashIcon,
  time: CalendarIcon,
  text: TypeIcon,
};

/** What the list is headed: a table's columns, a scatter plot's axes, or a chart's measures. */
export const fieldsTitle = ({ type }: Component, say: SayOf<typeof COMPONENTS>): string =>
  type === "table" ? "Columns" : type === "scatter" ? "Axes" : say("measures");

interface FieldListProps {
  readonly component: Component;
  readonly fields: readonly ShownField[];
  readonly result: DatasetResult | undefined;
  readonly edit: SendOp;
}

export function FieldList({ component, fields, result, edit }: FieldListProps): ReactNode {
  const [open, setOpen] = useState<string>();
  return (
    <ul className="-mx-2 flex flex-col">
      {fields.map((field) => {
        const shown = shownName(component, field);
        const opened = open === field.name;
        return (
          <li key={field.name} className={cn("rounded-control", opened && "bg-hover/60")}>
            <FieldRow
              shown={shown}
              kind={kindOf(component, field)}
              summary={summaryOf(component, field)}
              opened={opened}
              onToggle={() => {
                setOpen(opened ? undefined : field.name);
              }}
            />
            {opened ? (
              <FieldDetail
                component={component}
                field={field}
                shown={shown}
                result={result}
                edit={edit}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

interface FieldRowProps {
  readonly shown: string;
  readonly kind: Kind;
  readonly summary: string;
  readonly opened: boolean;
  readonly onToggle: () => void;
}

function FieldRow({ shown, kind, summary, opened, onToggle }: FieldRowProps): ReactNode {
  const Mark = MARKS[kind];
  const Chevron = opened ? ChevronDownIcon : ChevronRightIcon;
  return (
    <button
      type="button"
      aria-expanded={opened}
      className="flex w-full items-center gap-2.5 rounded-control px-2 py-1.5 text-left text-body hover:bg-hover/60"
      onClick={onToggle}
    >
      <span className="grid size-6 shrink-0 place-items-center rounded-md bg-hover text-fg-2">
        <Mark aria-hidden className="size-3.5" />
      </span>
      <span className={cn("min-w-0 flex-1 truncate", opened && "font-medium")}>{shown}</span>
      {summary === "" ? null : <span className="shrink-0 text-caption text-fg-2">{summary}</span>}
      <Chevron aria-hidden className="size-3.5 shrink-0 text-fg-2" />
    </button>
  );
}
