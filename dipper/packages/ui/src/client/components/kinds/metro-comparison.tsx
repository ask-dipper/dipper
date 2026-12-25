import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  TableRow,
  TableHead,
  TableCell,
  TableBody,
  TableHeader,
} from "../../../vendor/shadcn/table.tsx";
import { formatCount } from "../../data/format.ts";
import { PaintedCell } from "../table-cell.tsx";
import { titles, type Linked, type Metro, type Metric, type Selection } from "./metro-data.ts";

// Width inside the card padding. Allow room for a readable map beside every layout.
export function comparisonColumns(width: number): number {
  if (width < 648) {
    return 0;
  }
  if (width < 818) {
    return 1;
  }
  if (width < 988) {
    return 2;
  }
  return width < 1330 ? 3 : 4;
}
function comparisonWidth(fields: number): string {
  if (fields === 1) {
    return "clamp(300px, 37%, 320px)";
  }
  if (fields === 2) {
    return "375px";
  }
  return fields === 3 ? "min(510px, 44%)" : "min(625px, 46%)";
}

interface Sort {
  key: string;
  desc: boolean;
}

function compare(a: Metro, b: Metro, metric: Metric | undefined): number {
  return metric ? metric.read(a) - metric.read(b) : a.name.localeCompare(b.name);
}

function Heading({
  label,
  field,
  sort,
  change,
}: {
  label: string;
  field: string;
  sort: Sort;
  change: (sort: Sort) => void;
}): ReactNode {
  const sorted = sort.key === field;
  const name = field === "$name";
  const Arrow = sort.desc ? ArrowDownIcon : ArrowUpIcon;
  return (
    <TableHead
      aria-sort={sorted ? (sort.desc ? "descending" : "ascending") : "none"}
      className={`h-9 text-caption text-fg-2 ${name ? "" : "text-right"}`}
    >
      <button
        className="-outline-offset-3 inline-flex h-8 max-w-full items-center gap-1 hover:text-foreground"
        title={label}
        type="button"
        onClick={() => {
          change({ key: field, desc: sorted ? !sort.desc : !name });
        }}
      >
        {sorted && <Arrow className="size-3 shrink-0" />}
        <span className="truncate">{label}</span>
      </button>
    </TableHead>
  );
}

interface ComparisonProps {
  metro: Metro;
  link: Linked;
  fields: Metric[];
}

function MetricCells({ metro, link, fields }: ComparisonProps): ReactNode {
  const { main, fill } = link;
  const color = fill(metro);
  return fields.map((field) => {
    const primary = main.key === field.key;
    const paint =
      primary && fields.length > 1 ? { shade: `color-mix(in srgb,${color} 13%,transparent)` } : {};
    return (
      <PaintedCell
        key={field.key}
        paint={paint}
        className={`truncate py-1 text-right ${primary ? "font-semibold" : "text-fg-2"}`}
      >
        {field.write(metro)}
      </PaintedCell>
    );
  });
}

function ComparisonRow({ metro, link, fields }: ComparisonProps): ReactNode {
  const { active, pinned, show, pin, fill } = link;
  const clear = () => {
    show(undefined);
  };
  const hit: Selection = { code: metro.code, source: "row" };
  const color = fill(metro);
  return (
    <TableRow
      data-current={active?.code === metro.code}
      className="cursor-pointer border-line-faint hover:bg-hover data-[current=true]:bg-selected"
      onPointerEnter={() => {
        show(hit);
      }}
      onPointerLeave={clear}
      onMouseDown={(event) => {
        // Keep focus on the callout until the row click toggles it, including numeric cells.
        if (pinned === metro.code) {
          event.preventDefault();
        }
      }}
      onClick={() => {
        pin(hit);
      }}
    >
      <TableCell className="py-1">
        <button
          type="button"
          data-metro={metro.code}
          aria-pressed={pinned === metro.code}
          onFocus={() => {
            show(hit);
          }}
          onBlur={clear}
          className="flex h-6 max-w-full items-center gap-2"
        >
          <span className="size-2.5 shrink-0 rounded-chip" style={{ background: color }} />
          <span className="max-w-40 truncate" title={metro.full}>
            {metro.name}
          </span>
        </button>
      </TableCell>
      <MetricCells link={link} metro={metro} fields={fields} />
    </TableRow>
  );
}

// Keep scrolling local to the ranking. scrollIntoView would move the entire dashboard.
function useFollow(active: Selection | undefined) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = ref.current;
    if (!list || active?.source !== "map") {
      return;
    }
    const tr = list.querySelector<HTMLTableRowElement>("tr[data-current=true]");
    if (!tr) {
      return;
    }
    const top = tr.offsetTop;
    if (top < list.scrollTop + 36 || top + tr.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = top - list.clientHeight / 2;
    }
  }, [active?.code, active?.source]);
  return ref;
}

export function MetroComparison({ link, count }: { link: Linked; count: number }): ReactNode {
  const { main, metros } = link;
  const [sort, setSort] = useState<Sort>({ key: main.key, desc: true });
  const list = useFollow(link.active);
  const fields = link.fields.slice(0, count);
  const by = fields.find((m) => m.key === sort.key);
  const rows = metros.toSorted((a, b) => (sort.desc ? -1 : 1) * compare(a, b, by));
  function change(next: Sort) {
    setSort(next);
    list.current?.scrollTo({ top: 0 });
  }
  return (
    <div
      ref={list}
      className="relative min-w-0 overflow-auto pr-1"
      style={{ width: comparisonWidth(fields.length) }}
    >
      <table
        className="w-full table-fixed whitespace-nowrap text-body tabular-nums"
        aria-label={`${titles[link.level]} comparison`}
      >
        <colgroup>
          <col
            style={{ width: fields.length === 1 ? "59%" : fields.length === 2 ? "42%" : "32%" }}
          />
          {fields.map((field) => (
            <col key={field.key} />
          ))}
        </colgroup>
        <TableHeader className="sticky top-0 z-10 bg-card">
          <TableRow className="border-line-strong hover:bg-card">
            <Heading
              field="$name"
              label={`${titles[link.level]} (${formatCount(metros.length)})`}
              sort={sort}
              change={change}
            />
            {fields.map((field) => (
              <Heading
                key={field.key}
                field={field.key}
                label={field.label}
                sort={sort}
                change={change}
              />
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((m) => (
            <ComparisonRow key={m.code} metro={m} link={link} fields={fields} />
          ))}
        </TableBody>
      </table>
    </div>
  );
}
