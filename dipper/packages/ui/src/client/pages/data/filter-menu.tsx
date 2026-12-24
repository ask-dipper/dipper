// The Data page's Filter button: pick a column, a rule, and a value, in Dipper's own menus.
import type { CubeColumn, CubeSegment } from "@dipper/core/browser";
import { ListFilterIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import { PILL, PillChoice, PillName } from "../../inputs/fields.tsx";
import { TypeIcon } from "./type-icon.tsx";
import { DATE_RANGES, RULES, rulesFor, takesValue, type RowFilter, type Rule } from "./view.ts";

const YES_NO = [
  { value: "true", label: "Yes" },
  { value: "false", label: "No" },
];

/** The value a rule starts with: the first choice where the column offers choices. */
function firstValue(column: CubeColumn, rule: Rule): string {
  if (rule === "in") {
    return DATE_RANGES[0];
  }
  return column.type === "boolean" ? "true" : "";
}

interface ValueProps {
  readonly column: CubeColumn;
  readonly filter: RowFilter;
  readonly onChange: (value: string) => void;
}

/** What the rule compares with: a choice for a date or a yes-or-no column, or a box to type in. */
function Value({ column, filter, onChange }: ValueProps): ReactNode {
  if (!takesValue(filter.rule)) {
    return null;
  }
  if (filter.rule === "in" || column.type === "boolean") {
    const options =
      filter.rule === "in" ? DATE_RANGES.map((range) => ({ value: range, label: range })) : YES_NO;
    return <PillChoice label="Value" value={filter.value} options={options} onChange={onChange} />;
  }
  return (
    <label className={`${PILL} cursor-text`}>
      <PillName>Value</PillName>
      <Input
        aria-label="Value"
        type={column.type === "number" ? "number" : "text"}
        className="h-6 border-0 bg-transparent p-0 text-[13px] shadow-none focus-visible:ring-0 md:text-[13px] dark:bg-transparent"
        value={filter.value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </label>
  );
}

interface FilterMenuProps {
  /** The columns a filter can name. */
  readonly columns: readonly CubeColumn[];
  readonly onAdd: (filter: RowFilter) => void;
}

interface SegmentChoicesProps {
  /** The cube's segments, which each keep the rows of a filter saved under a name. */
  readonly segments: readonly CubeSegment[];
  readonly onAdd: (filter: RowFilter) => void;
}

/**
 * The cube's segments, above the column rule, as a short menu: each keeps the rows in it, the
 * same rows its name keeps in Columns. A segment already kept isn't offered.
 */
function SegmentChoices({ segments, onAdd }: SegmentChoicesProps): ReactNode {
  if (segments.length === 0) {
    return null;
  }
  return (
    <section aria-label="Segments" className="-mx-1 flex flex-col gap-1">
      <h3 className="px-1 text-[12px] leading-4 text-fg-3">Keep the rows in a segment</h3>
      <ul className="flex flex-col">
        {segments.map((segment) => (
          <li key={segment.name}>
            <button
              type="button"
              onClick={() => {
                onAdd({ member: segment.name, rule: "segment", value: "" });
              }}
              className="flex w-full items-center gap-2 rounded-chip px-1.5 py-1.5 text-left text-[13px] font-medium text-foreground outline-none hover:bg-hover focus-visible:ring-[3px] focus-visible:ring-ring"
            >
              <TypeIcon type="segment" />
              <span className="min-w-0 truncate">{segment.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function startOn(column: CubeColumn): RowFilter {
  const [rule = "empty"] = rulesFor(column.type);
  return { member: column.name, rule, value: firstValue(column, rule) };
}

interface FormProps extends FilterMenuProps {
  /** The column the form opens on. */
  readonly first: CubeColumn;
}

/** The three fields and Add filter. It starts over each time the popover opens. */
function FilterForm({ columns, first, onAdd }: FormProps): ReactNode {
  const [filter, setFilter] = useState(() => startOn(first));
  const column = columns.find(({ name }) => name === filter.member) ?? first;
  const ready = !takesValue(filter.rule) || filter.value.trim() !== "";
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) {
          onAdd({ ...filter, value: filter.value.trim() });
        }
      }}
    >
      <PillChoice
        label="Column"
        value={column.name}
        options={columns.map(({ name, title }) => ({ value: name, label: title }))}
        onChange={(name) => {
          setFilter(startOn(columns.find((each) => each.name === name) ?? first));
        }}
      />
      <PillChoice
        label="Rule"
        value={filter.rule}
        options={rulesFor(column.type).map((rule) => ({ value: rule, label: RULES[rule].label }))}
        onChange={(picked) => {
          const rule = rulesFor(column.type).find((each) => each === picked) ?? filter.rule;
          setFilter({ ...filter, rule, value: firstValue(column, rule) });
        }}
      />
      <Value
        column={column}
        filter={filter}
        onChange={(value) => {
          setFilter({ ...filter, value });
        }}
      />
      <Button type="submit" size="sm" disabled={!ready} className="self-end">
        Add filter
      </Button>
    </form>
  );
}

export function FilterMenu({
  columns,
  segments,
  onAdd,
}: FilterMenuProps & Pick<SegmentChoicesProps, "segments">): ReactNode {
  const [open, setOpen] = useState(false);
  const [first] = columns;
  if (first === undefined) {
    return null;
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="shrink-0 gap-1.5 text-fg-2">
          <ListFilterIcon aria-hidden="true" /> Filter
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label="Filter" className="flex w-80 flex-col gap-4">
        <SegmentChoices
          segments={segments}
          onAdd={(filter) => {
            onAdd(filter);
            setOpen(false);
          }}
        />
        <FilterForm
          columns={columns}
          first={first}
          onAdd={(filter) => {
            onAdd(filter);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
