// Prototype only. Inspect computed and connected cells, edit assumptions in place.
import {
  Database,
  FunctionSquare,
  LockKeyhole,
  Pencil,
  ArrowRight,
  CornerDownRight,
} from "lucide-react";
import { type ReactNode, useState, type KeyboardEvent } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import {
  address,
  cellAt,
  drivers,
  months,
  period,
  type Book,
  type Cell,
  type Driver,
} from "./plan.ts";

export interface PlanProps {
  book: Book;
  col: number;
  row: number;
  select: (col: number, row: number) => void;
  change: (col: number, driver: Driver, value: number) => void;
}
const symbols = { Connected: Database, Manual: Pencil, Calculated: FunctionSquare };
function Source({ kind }: { kind: Cell["kind"] }) {
  const Icon = symbols[kind];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-xs font-medium",
        kind === "Connected" && "text-info",
        kind === "Manual" && "text-good",
        kind === "Calculated" && "text-fg-2",
      )}
    >
      <Icon size={14} />
      {kind}
    </span>
  );
}
function Entry({
  cell,
  label,
  save,
}: {
  cell: Cell;
  label: string;
  save: (value: number) => void;
}) {
  const [text, setText] = useState<string>();
  const { min, max } = drivers[cell.driver ?? "growth"];
  const cleaned = text?.replaceAll(/[$,%]/gu, "").trim();
  const value = Number(cleaned);
  const invalid =
    text !== undefined && (cleaned === "" || !Number.isFinite(value) || value < min || value > max);
  function commit() {
    if (text !== undefined && !invalid && value !== cell.value) {
      save(value);
    }
    setText(undefined);
  }
  return (
    <input
      aria-label={label}
      inputMode="decimal"
      className="h-full w-full min-w-0 bg-transparent px-3 text-right font-semibold text-good outline-none focus:bg-card focus:text-foreground focus:ring-2 focus:ring-water-deep focus:ring-inset aria-invalid:ring-bad"
      value={text ?? cell.text}
      aria-invalid={invalid}
      title={`Enter ${String(min)} to ${String(max)}`}
      onFocus={(event) => {
        setText(String(cell.value));
        event.currentTarget.select();
      }}
      onChange={(event) => {
        setText(event.currentTarget.value);
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setText(String(cell.value));
          event.currentTarget.select();
        }
        if (event.key === "Enter" && !invalid) {
          event.currentTarget.blur();
        }
      }}
    />
  );
}
function move(event: KeyboardEvent<HTMLTableElement>) {
  const pos = event.target instanceof HTMLElement ? event.target.closest("td") : null;
  if (
    !pos ||
    (event.target instanceof HTMLInputElement && ["ArrowLeft", "ArrowRight"].includes(event.key))
  ) {
    return;
  }
  const offsets: Record<string, number[]> = {
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
  };
  const shift = offsets[event.key];
  if (!shift) {
    return;
  }
  const col = Number(pos.dataset["col"]) + (shift[0] ?? 0);
  const row = Number(pos.dataset["row"]) + (shift[1] ?? 0);
  const next = event.currentTarget.querySelector<HTMLElement>(
    `td[data-col="${String(col)}"][data-row="${String(row)}"] :is(button,input)`,
  );
  event.preventDefault();
  next?.focus();
}
function Grid({ plan, sheet }: { plan: PlanProps; sheet: boolean }) {
  const { book, select, change } = plan;
  const active = cellAt(book, plan.col, plan.row);
  return (
    <div className="overflow-x-auto">
      <table
        aria-label="Monthly operating plan"
        className={cn(
          "w-full table-fixed border-separate border-spacing-0 tabular-nums",
          sheet ? "min-w-[860px] text-sm" : "min-w-[774px] text-chart-body",
        )}
        onKeyDown={move}
      >
        <thead>
          {sheet && (
            <tr className="bg-sunken text-xs text-fg-2">
              <th className="w-10 border-r border-b" />
              {Array.from("ABCDEFG", (letter, i) => (
                <th
                  key={letter}
                  className={cn(
                    "h-7 border-r border-b font-medium",
                    i === 0 && "w-52",
                    plan.col === i - 1 && "bg-selected text-info",
                  )}
                >
                  {letter}
                </th>
              ))}
            </tr>
          )}
          <tr className="text-left">
            {sheet && (
              <th className="border-r border-b bg-sunken text-center text-xs font-medium text-fg-3">
                1
              </th>
            )}
            <th
              className={cn("w-44 border-b px-3 align-middle font-semibold", sheet && "border-r")}
            >
              {sheet ? "Operating plan" : "Monthly breakdown"}
            </th>
            {months.map((m, i) => (
              <th
                key={m}
                className={cn(
                  "border-b px-3 py-3 text-right align-middle font-semibold",
                  sheet && "border-r",
                  i === 3 && "border-l border-l-line-strong",
                )}
              >
                {m}
                <div className="mt-0.5 text-xs font-normal text-fg-3">
                  {i < 3 ? "Actual" : "Plan"}
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {book[0]?.map(({ name }, r) => {
            const total = [0, 4, 7].includes(r);
            return (
              <tr
                key={name}
                className={cn(total && "font-semibold", !sheet && total && "bg-sunken/60")}
              >
                {sheet && (
                  <th
                    className={cn(
                      "border-r border-b bg-sunken text-center align-middle text-xs font-medium text-fg-3",
                      plan.row === r && "bg-selected text-info",
                    )}
                  >
                    {r + 2}
                  </th>
                )}
                <th
                  scope="row"
                  className={cn(
                    "border-b px-3 text-left align-middle font-medium",
                    total ? "font-semibold" : "text-fg-2",
                    sheet && "border-r",
                  )}
                >
                  {name}
                </th>
                {book.map((_, c) => {
                  const cell = cellAt(book, c, r);
                  const id = address(c, r);
                  const selected = plan.col === c && plan.row === r;
                  const driver = cell.driver;
                  const label = `${period(c)} ${name}`;
                  return (
                    <td
                      key={id}
                      data-col={c}
                      data-row={r}
                      onFocus={() => {
                        select(c, r);
                      }}
                      className={cn(
                        "relative border-b p-0 text-right align-middle hover:bg-hover",
                        sheet ? "h-10 border-r" : "h-12 border-line-faint",
                        c === 3 && "border-l border-l-line-strong",
                        driver && "bg-good-bg/60",
                        active.refs.includes(id) && "bg-selected",
                        selected && "z-1 outline-2 -outline-offset-2 outline-water-deep",
                      )}
                    >
                      {driver ? (
                        <Entry
                          cell={cell}
                          label={label}
                          save={(v) => {
                            change(c, driver, v);
                          }}
                        />
                      ) : (
                        <button
                          className={cn(
                            "h-full w-full cursor-pointer px-3 text-right",
                            cell.kind === "Connected" && "text-info",
                          )}
                          type="button"
                          onClick={() => {
                            select(c, r);
                          }}
                          aria-label={`${label} ${cell.text} ${cell.kind}`}
                        >
                          {cell.text}
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
      <Source kind="Connected" />
      <Source kind="Manual" />
      <Source kind="Calculated" />
    </div>
  );
}
export function Spreadsheet(plan: PlanProps): ReactNode {
  const { book, col, row } = plan;
  const cell = cellAt(book, col, row);
  const [formulas, setFormulas] = useState(false);
  return (
    <section className="overflow-hidden rounded-card bg-card shadow-card">
      <div className="flex flex-wrap items-center gap-3 border-b pr-4">
        <Legend />
        <button
          type="button"
          className="ml-auto inline-flex items-center gap-2 rounded-chip px-2 py-1 text-xs font-medium text-fg-2 hover:bg-hover aria-pressed:bg-selected"
          aria-pressed={formulas}
          onClick={() => {
            setFormulas(!formulas);
          }}
        >
          <FunctionSquare size={15} />
          Formula list
        </button>
      </div>
      <div className="flex items-center gap-3 border-b py-2 pr-4 text-sm">
        <b className="w-16 border-r text-center font-semibold text-info">{address(col, row)}</b>
        <span className="font-serif text-lg italic text-fg-3">fx</span>
        <code className="mr-auto">{cell.formula}</code>
        <Source kind={cell.kind} />
      </div>
      <Grid plan={plan} sheet />
      <div className="flex flex-wrap items-center gap-3 px-4 py-3 text-xs text-fg-2">
        <span className="rounded-chip bg-selected px-3 py-1.5 font-semibold text-info">
          Operating plan
        </span>{" "}
        {period(col)} · {cell.name}{" "}
        <span className="ml-auto">
          {cell.kind === "Manual"
            ? "Press Enter to apply"
            : "Select a green cell to edit an assumption"}
        </span>
      </div>
      {formulas && (
        <div className="grid gap-2 border-t p-4 text-sm md:grid-cols-2">
          {book[col]?.map((item, i) => (
            <button
              type="button"
              key={item.name}
              className="flex items-center gap-3 rounded-chip p-1 text-left hover:bg-hover"
              onClick={() => {
                plan.select(col, i);
              }}
            >
              <span className="text-info">{address(col, i)}</span>
              {item.name}
              <code className="ml-auto text-xs">{item.formula}</code>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
function Inspector({ plan }: { plan: PlanProps }) {
  const { col, row, book, select } = plan;
  const cell = cellAt(book, col, row);
  const driver = cell.driver;
  const linked = book.flatMap((column, c) => column.map((item, r) => ({ item, c, r })));
  const from = linked.filter(({ c, r }) => cell.refs.includes(address(c, r)));
  const to = linked.filter(({ item }) => item.refs.includes(address(col, row)));
  return (
    <aside className="rounded-card bg-card p-5 shadow-card" aria-label="Cell details">
      <div className="flex items-center justify-between">
        <Source kind={cell.kind} />
        <span className="text-xs text-fg-3">{period(col)}</span>
      </div>
      <h2 className="mt-5 text-sm font-medium text-fg-2">{cell.name}</h2>
      <div className="mt-1 text-2xl font-semibold tracking-tight">{cell.text}</div>
      {driver && (
        <input
          className="mt-4 w-full accent-water-deep"
          type="range"
          aria-label={`Adjust ${cell.name}`}
          value={cell.value}
          min={drivers[driver].min}
          max={drivers[driver].max}
          step={drivers[driver].step}
          onChange={(e) => {
            plan.change(col, driver, e.currentTarget.valueAsNumber);
          }}
        />
      )}
      <p className="mt-3 flex items-center gap-2 text-sm text-fg-2">
        {cell.kind === "Connected" && <LockKeyhole size={14} />}
        {cell.detail}
      </p>
      {cell.kind === "Connected" && (
        <p className="mt-3 text-xs text-fg-3">Read-only sample from Cube</p>
      )}
      {cell.kind === "Calculated" && (
        <code className="mt-2 block text-xs text-fg-2">{cell.formula}</code>
      )}
      {[
        { title: "Calculated from", items: from },
        { title: "Used in", items: to },
      ].map(
        ({ title, items }) =>
          items.length > 0 && (
            <div key={title} className="mt-5 border-t pt-4">
              <h3 className="mb-2 text-xs font-semibold text-fg-3">{title}</h3>
              {items.map(({ item, c, r }) => (
                <button
                  type="button"
                  key={address(c, r)}
                  className="flex w-full items-center gap-2 rounded-chip py-2 text-left text-chart-body hover:bg-hover"
                  onClick={() => {
                    select(c, r);
                  }}
                >
                  <CornerDownRight size={14} className="text-fg-3" />
                  <span className="flex-1">
                    {item.name}
                    <span className="block text-xs text-fg-3">
                      {period(c)} · {item.text}
                    </span>
                  </span>
                  <ArrowRight size={14} />
                </button>
              ))}
            </div>
          ),
      )}
    </aside>
  );
}
export function Model(plan: PlanProps): ReactNode {
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_270px]">
      <section className="min-w-0 overflow-hidden rounded-card bg-card shadow-card">
        <Grid plan={plan} sheet={false} />
        <Legend />
      </section>
      <Inspector plan={plan} />
    </div>
  );
}
