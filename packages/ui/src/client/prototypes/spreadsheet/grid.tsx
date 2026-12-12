// One sheet for both prototypes. The inspector never rearranges the cells.
import {
  Bold,
  Eye,
  EyeOff,
  Italic,
  List,
  LockKeyhole,
  PanelRight,
  Scan,
  ShieldAlert,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { drivers, lines, money, period, quarter, type Book, type Driver } from "./plan.ts";
import {
  bounds,
  caption,
  cells,
  columns,
  fixed,
  kind,
  byCell,
  rectangle,
  rows,
  scratch,
  type Area,
  type SheetState,
} from "./ranges.ts";
import { Frame } from "./frame.tsx";
import { EditRange, Inspector, RangeLabel, tone, type RangeContext } from "./inspector.tsx";

export interface PlanProps {
  book: Book;
  col: number;
  row: number;
  select: (col: number, row: number) => void;
  change: (col: number, driver: Driver, value: number) => void;
  locked: (driver: Driver) => boolean;
}
interface SheetProps {
  actions: ReactNode;
  outlook: () => void;
  plan: PlanProps;
  sheet: SheetState;
  save: (next: SheetState) => void;
  inspected: boolean;
  inspect: (open: boolean) => void;
  selection: string[];
  setSelection: (ids: string[]) => void;
  visible: boolean;
  toggle: () => void;
}
function position(ref: string) {
  const [start = "", end = start] = ref.split(":");
  return {
    gridColumn: `${String(start.charCodeAt(0) - 63)} / ${String(end.charCodeAt(0) - 62)}`,
    gridRow: `${String(Number(start.slice(1)) + 1)} / ${String(Number(end.slice(1)) + 2)}`,
  };
}
function Overlay({ range, ctx }: { range: Area; ctx: RangeContext }) {
  const type = kind(range, ctx.values, ctx.sheet);
  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none z-1 flex items-start border border-current/60 pl-1.5",
        tone(type),
      )}
      style={position(range.ref)}
    >
      <RangeLabel range={range} type={type} />
    </div>
  );
}
function lockedMessage(
  id: string,
  ctx: Pick<RangeContext, "values"> & { areas: Map<string, Area> },
  book: Book,
) {
  const range = ctx.areas.get(id);
  if (range?.locked === true) {
    return `${range.name} is locked. Inspect the range to see why.`;
  }
  const cell = ctx.values.get(id);
  if (cell?.kind === "Connected") {
    return "This value comes from Cube. Refresh the sample actuals to change it.";
  }
  if (cell?.kind === "Calculated") {
    return "This sample formula is fixed. Change its inputs to update the result.";
  }
  if (caption(book, id) !== undefined) {
    return "This heading belongs to the sample plan.";
  }
  return "";
}
function neighbor(id: string, key: string) {
  const c = id.charCodeAt(0),
    r = Number(id.slice(1));
  const col = c + Number(key === "ArrowRight") - Number(key === "ArrowLeft");
  const row = r + Number(key === "ArrowDown") - Number(key === "ArrowUp");
  return (
    String.fromCharCode(Math.max(65, Math.min(64 + columns.length, col))) +
    String(Math.max(1, Math.min(rows.length, row)))
  );
}
function inputProblem(driver: Driver, n: number) {
  const { min, max } = drivers[driver];
  return !Number.isFinite(n) || n < min || n > max
    ? `Enter a value between ${String(min)} and ${String(max)}.`
    : "";
}
function sampleSelection(id: string, plan: PlanProps) {
  const col = id.charCodeAt(0) - 66;
  const row = lines.indexOf(Number(id.slice(1)));
  if (col >= 0 && col < plan.book.length && row >= 0) {
    plan.select(col, row);
  }
}
export function Spreadsheet({
  actions,
  outlook,
  plan,
  sheet,
  save,
  inspected,
  inspect,
  selection,
  setSelection,
  visible,
  toggle,
}: SheetProps): ReactNode {
  const [directory, setDirectory] = useState(false);
  const [asking, setAsking] = useState(false);
  const ask = Boolean(actions) && asking && inspected;
  function toggleAsk() {
    setAsking(!ask);
    setDirectory(false);
    inspect(true);
  }
  const [modal, setModal] = useState(false);
  const [warning, warn] = useState("");
  const [editing, edit] = useState<string>();
  const [inline, setInline] = useState(false);
  const drag = useRef("");
  const cancel = useRef(false);
  const anchor = useRef(selection[0] ?? "E2");
  const grid = useRef<HTMLDivElement>(null);
  const values = fixed(plan.book);
  const id = selection[0] ?? "E2";
  const cell = values.get(id);
  const areas = byCell(sheet.ranges);
  const match = areas.get(id);
  const current = selection.length === 1 || match?.ref === bounds(selection) ? match : undefined;
  const label = caption(plan.book, id);
  const formula = cell?.formula ?? label ?? sheet.notes[id] ?? "";
  const text = cell?.text ?? label ?? scratch(id, sheet, values);
  const ctx = { sheet, values, selected: selection, current, pick, save };
  const protection = lockedMessage(id, { areas, values }, plan.book);
  useEffect(() => {
    function stop() {
      drag.current = "";
    }
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => {
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
  }, []);
  function pick(ref: string, block: ScrollLogicalPosition = "nearest") {
    const ids = cells(ref);
    const first = ids[0] ?? id;
    anchor.current = first;
    setSelection(ids);
    setDirectory(false);
    warn("");
    sampleSelection(first, plan);
    grid.current
      ?.querySelector(`[data-address="${first}"]`)
      ?.scrollIntoView({ block, inline: "nearest" });
  }
  function begin(inCell: boolean, initial?: string) {
    if (protection) {
      warn(protection);
      return;
    }
    warn("");
    cancel.current = false;
    setInline(inCell);
    edit(initial ?? (cell?.driver ? String(cell.value) : formula));
  }
  function commit(raw: string) {
    edit(undefined);
    if (cancel.current) {
      cancel.current = false;
      return;
    }
    if (protection) {
      warn(protection);
      return;
    }
    if (cell?.driver) {
      const cleaned = raw.replaceAll(/[$,%]/gu, "").trim();
      const n = cleaned ? Number(cleaned) : Number.NaN;
      const issue = inputProblem(cell.driver, n);
      if (issue) {
        warn(issue);
        return;
      }
      if (n !== cell.value) {
        plan.change(id.charCodeAt(0) - 66, cell.driver, n);
      }
    } else if (raw !== formula) {
      save({ ...sheet, notes: { ...sheet.notes, [id]: raw } });
    }
  }
  function submit(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      cancel.current = true;
      edit(undefined);
      setInline(false);
      grid.current?.focus();
    }
    if (e.key === "Enter") {
      e.currentTarget.blur();
      grid.current?.focus();
    }
  }
  function clear() {
    const blocked = selection
      .map((key) => lockedMessage(key, { areas, values }, plan.book))
      .find(Boolean);
    if (blocked !== undefined) {
      warn(blocked);
      return;
    }
    if (selection.some((key) => values.has(key))) {
      warn("The plan needs a numeric assumption here. Enter a replacement value.");
      return;
    }
    save({
      ...sheet,
      notes: { ...sheet.notes, ...Object.fromEntries(selection.map((key) => [key, ""])) },
    });
  }
  function keys(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target instanceof HTMLInputElement || e.ctrlKey || e.metaKey || e.altKey) {
      return;
    }
    if (e.key.startsWith("Arrow")) {
      e.preventDefault();
      const to = neighbor(selection.at(-1) ?? id, e.key);
      if (e.shiftKey) {
        setSelection(rectangle(anchor.current, to));
      } else {
        pick(to);
      }
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      clear();
    } else if (e.key === "Enter" || e.key === "F2") {
      e.preventDefault();
      begin(true);
    } else if (e.key.length === 1) {
      e.preventDefault();
      begin(true, e.key);
    }
  }
  function format(style: "bold" | "italic") {
    const formats = { ...sheet.formats };
    for (const key of selection) {
      formats[key] = { ...formats[key], [style]: sheet.formats[id]?.[style] !== true };
    }
    save({ ...sheet, formats });
  }
  function panel(list: boolean) {
    setAsking(false);
    setDirectory(list);
    inspect(true);
  }
  function rangeDialog() {
    warn("");
    setModal(true);
  }
  function tile(key: string, r: number) {
    const data = values.get(key);
    const range = areas.get(key);
    const title = caption(plan.book, key);
    const value = data?.text ?? title ?? scratch(key, sheet, values);
    const style = sheet.formats[key];
    const heading = key.startsWith("A") || (r === 1 && title !== undefined);
    const canType =
      title === undefined && (!data || data.driver !== undefined) && range?.locked !== true;
    const special = [2, 6, 11].includes(r) && key.charCodeAt(0) <= 71;
    const numeric =
      !heading && Boolean(value) && !Number.isNaN(Number(value.replaceAll(/[$,%]/gu, "")));
    const summary = data ? `${period(key.charCodeAt(0) - 66)} ${data.name}` : value;
    return (
      <div
        key={key}
        data-address={key}
        role="gridcell"
        aria-label={`${key} ${summary}${range?.locked === true ? " locked" : ""}`}
        aria-selected={selection.includes(key)}
        className={cn(
          "relative flex min-w-0 items-center border-r border-b border-line-faint px-2.5 text-chart-body hover:bg-hover",
          !heading && "justify-end",
          r === 1 && title !== undefined && "bg-sunken/70 font-semibold",
          special && "bg-sunken/40 font-semibold",
          data?.driver && "bg-good-bg/50 text-good",
          data?.kind === "Connected" && "text-info",
          cell?.refs.includes(key) === true && "bg-selected",
          numeric && "tabular-nums",
          style?.bold === true && "font-bold",
          style?.italic === true && "italic",
          r === 14 && key.charCodeAt(0) <= 68 && "bg-sunken/60 text-fg-2",
          key === "A19" && "text-fg-3",
          range && visible && "items-end pb-1",
          key === "E1" && "border-l border-line-strong",
        )}
        style={position(key)}
        onPointerDown={(e) => {
          if (e.target instanceof HTMLInputElement) {
            return;
          }
          if (e.button === 2 && selection.includes(key)) {
            return;
          }
          if (e.shiftKey) {
            setSelection(rectangle(anchor.current, key));
          } else {
            pick(key);
          }
          e.preventDefault();
          drag.current = anchor.current;
          grid.current?.focus({ preventScroll: true });
        }}
        onPointerEnter={(e) => {
          if (drag.current && e.buttons === 1) {
            setSelection(rectangle(drag.current, key));
          }
        }}
        onPointerUp={() => {
          if (drag.current && drag.current !== key) {
            setSelection(rectangle(drag.current, key));
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          rangeDialog();
        }}
        onDoubleClick={() => {
          begin(true);
        }}
      >
        {inline && editing !== undefined && id === key ? (
          <input
            autoFocus
            aria-label={`Edit ${id}`}
            className="absolute inset-0 z-10 w-full bg-card px-2 text-right text-foreground outline-2 outline-water-deep"
            value={editing}
            onChange={(e) => {
              edit(e.target.value);
            }}
            onKeyDown={submit}
            onBlur={(e) => {
              commit(e.currentTarget.value);
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
            }}
          />
        ) : (
          <span
            className={cn("truncate", canType ? "cursor-text" : "cursor-default")}
            title={value}
          >
            {value}
          </span>
        )}
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col">
      {actions !== undefined && (
        <Frame
          ranges={sheet.ranges}
          ask={ask}
          toggleAsk={toggleAsk}
          outlook={outlook}
          jump={(ref) => {
            pick(ref, "center");
            panel(false);
          }}
        />
      )}
      <div
        className={cn(
          "grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]",
          inspected &&
            "grid-cols-[minmax(0,1fr)_294px] max-md:grid-cols-[minmax(0,1fr)_min(275px,60vw)]",
        )}
      >
        <section className="flex min-w-0 flex-col overflow-hidden bg-card">
          <div className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-b px-2">
            {actions}
            {actions !== undefined && <div className="mx-1 h-5 border-r" />}
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Bold"
              aria-pressed={Boolean(sheet.formats[id]?.bold)}
              className="aria-pressed:bg-selected"
              onClick={() => {
                format("bold");
              }}
            >
              <Bold />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Italic"
              aria-pressed={Boolean(sheet.formats[id]?.italic)}
              className="aria-pressed:bg-selected"
              onClick={() => {
                format("italic");
              }}
            >
              <Italic />
            </Button>
            <div className="mx-1 h-5 border-r" />
            <Button size="sm" variant="ghost" onClick={toggle}>
              {visible ? <Eye /> : <EyeOff />}
              {visible ? "Hide ranges" : "Show ranges"}
            </Button>
            <Button size="sm" variant="ghost" onClick={rangeDialog}>
              <Scan />
              {current ? "Edit range" : "Define range"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto"
              onClick={() => {
                panel(true);
              }}
            >
              <List />
              Named ranges
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="aria-pressed:bg-selected"
              aria-pressed={inspected && !ask}
              onClick={() => {
                setDirectory(false);
                setAsking(false);
                inspect(ask || !inspected);
              }}
            >
              <PanelRight />
              Inspector
            </Button>
          </div>
          <div className="flex h-9 shrink-0 items-center gap-3 border-b pr-3 text-sm">
            <b className="w-20 shrink-0 border-r text-center font-semibold text-info">
              {bounds(selection)}
            </b>
            <span className="font-serif text-lg italic text-fg-3">fx</span>
            <input
              aria-label="Formula bar"
              className="min-w-0 flex-1 bg-transparent font-mono text-chart-body outline-none"
              placeholder="Enter a value or =B15*B16"
              readOnly={Boolean(protection)}
              value={!inline && editing !== undefined ? editing : formula}
              onFocus={() => {
                if (!protection) {
                  begin(false);
                }
              }}
              onKeyDown={submit}
              onChange={(e) => {
                edit(e.target.value);
              }}
              onBlur={(e) => {
                if (!inline && editing !== undefined) {
                  commit(e.currentTarget.value);
                }
              }}
            />
            {current ? (
              <button
                type="button"
                onClick={() => {
                  panel(false);
                }}
                className="flex max-w-[42%] shrink-0"
              >
                <RangeLabel type={kind(current, values, sheet)} range={current} />
              </button>
            ) : (
              protection && <LockKeyhole size={14} />
            )}
          </div>
          {warning && (
            <div
              role="alert"
              className="flex items-center gap-2 bg-warning-bg px-3 py-2 text-chart-body text-warning"
            >
              <ShieldAlert size={16} />
              {warning}
              <button
                type="button"
                className="ml-auto underline"
                onClick={() => {
                  panel(false);
                }}
              >
                Inspect
              </button>
              <button
                type="button"
                aria-label="Dismiss"
                onClick={() => {
                  warn("");
                }}
              >
                <X size={15} />
              </button>
            </div>
          )}
          <div
            ref={grid}
            role="grid"
            aria-label="Operating plan"
            tabIndex={0}
            onKeyDown={keys}
            onPaste={(e) => {
              if (e.target instanceof HTMLInputElement) {
                return;
              }
              e.preventDefault();
              const raw = e.clipboardData.getData("text/plain").trimEnd();
              if (protection || selection.length > 1 || /[\t\n]/u.test(raw)) {
                warn(protection || "Paste into one editable cell at a time in this preview.");
              } else {
                commit(raw);
              }
            }}
            className="relative min-h-0 flex-1 scroll-pt-[26px] scroll-pl-9 overflow-auto outline-none [container-type:inline-size]"
          >
            <div
              className="isolate grid select-none"
              style={{
                gridTemplateColumns: `36px 180px repeat(${String(columns.length - 1)}, minmax(clamp(112px, calc((100cqw - 216px) / 6), 144px), 1fr))`,
                gridTemplateRows: `26px ${rows.map((r) => (visible && sheet.ranges.some((a) => Number(a.ref.split(":")[0]?.slice(1)) === r) ? "40px" : [7, 10, 13, 18].includes(r) ? "22px" : "30px")).join(" ")}`,
              }}
            >
              <div className="sticky top-0 left-0 z-20 border-r border-b bg-sunken" />
              {columns.map((c) => (
                <span
                  key={c}
                  className={cn(
                    "sticky top-0 z-10 flex items-center justify-center border-r border-b bg-sunken text-xs text-fg-3",
                    selection.some((k) => k.startsWith(c)) && "bg-selected font-semibold text-info",
                  )}
                >
                  {c}
                </span>
              ))}
              {rows.map((r) => (
                <div role="row" className="contents" key={r}>
                  <div
                    className={cn(
                      "sticky left-0 z-10 flex items-center justify-center border-r border-b bg-sunken text-xs text-fg-3",
                      selection.some((k) => k.slice(1) === String(r)) &&
                        "bg-selected font-semibold text-info",
                    )}
                    style={{ gridColumn: 1, gridRow: r + 1 }}
                  >
                    {r}
                  </div>
                  {columns.map((c) => tile(c + String(r), r))}
                </div>
              ))}
              {visible && sheet.ranges.map((a) => <Overlay key={a.id} range={a} ctx={ctx} />)}
              <div
                style={position(bounds(selection))}
                className="pointer-events-none z-2 border-2 border-water-deep bg-selected/15"
              />
            </div>
          </div>
          <div className="flex h-8 shrink-0 items-center gap-4 overflow-x-auto border-t bg-card px-3 text-xs whitespace-nowrap text-fg-2">
            <button
              type="button"
              className="font-semibold text-info hover:underline"
              onClick={() => {
                pick("A1");
              }}
            >
              Operating plan
            </button>
            <button
              type="button"
              className="text-info hover:underline"
              onClick={() => {
                pick("B15", "center");
              }}
            >
              Scratch calculations
            </button>
            <span className="hidden border-l pl-4 text-fg-3 lg:block">
              Double-click to edit · Drag to select
            </span>
            <span className="ml-auto">
              {selection.length > 1
                ? `${String(selection.length)} cells`
                : protection
                  ? "Read only"
                  : "Editable"}
            </span>
            <span className="border-l pl-4" aria-live="polite">
              Q1 net revenue{" "}
              <strong className="ml-1 text-foreground">{money(quarter(plan.book, 0))}</strong>
            </span>
          </div>
        </section>
        {inspected && (
          <Inspector
            ctx={ctx}
            ask={ask}
            toggleAsk={actions !== undefined ? toggleAsk : undefined}
            directory={directory}
            setDirectory={setDirectory}
            close={() => {
              setAsking(false);
              inspect(false);
            }}
            edit={rangeDialog}
            text={text}
            formula={formula}
          />
        )}
        {modal && (
          <EditRange
            ctx={ctx}
            close={() => {
              setModal(false);
            }}
          />
        )}
      </div>
    </div>
  );
}
