// One sheet for both prototypes. The inspector never rearranges the cells.
import {
  Bold,
  MessageCircle,
  Plus,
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
import {
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { lines, money, period, quarter, type PlanProps } from "./plan.ts";
import {
  bounds,
  caption,
  cells,
  columns,
  fixed,
  kind,
  byCell,
  monthIndex,
  resolveRef,
  rectangle,
  rows,
  scratch,
  type SheetState,
} from "./ranges.ts";
import { FloatingAsk } from "./ask.tsx";
import { lockedMessage, inputProblem } from "./commands.ts";
import { Frame } from "./frame.tsx";
import { EditRange, Inspector, tone } from "./inspector.tsx";

export interface SheetProps {
  displayTools?: ReactNode;
  actions: ReactNode;
  outlook: () => void;
  plan: PlanProps;
  sheet: SheetState;
  sheets: SheetState[];
  activate: (name: string, ids?: string[]) => void;
  addSheet: () => void;
  save: (next: SheetState) => "draft" | "published";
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
function sampleSelection(id: string, plan: PlanProps) {
  const col = id.charCodeAt(0) - 66;
  const row = lines.indexOf(Number(id.slice(1)));
  if (col >= 0 && col < plan.book.length && row >= 0) {
    plan.select(col, row);
  }
}
export function Spreadsheet({
  displayTools,
  actions,
  outlook,
  plan,
  sheet,
  sheets,
  activate,
  addSheet,
  save,
  inspected,
  inspect,
  selection,
  setSelection,
  visible,
  toggle,
}: SheetProps): ReactNode {
  const [hovered, hover] = useState<string>();
  const [directory, setDirectory] = useState(false);
  const [ask, setAsking] = useState(false);
  function toggleAsk() {
    setAsking((v) => !v);
  }
  const [modal, setModal] = useState(false);
  const [warning, warn] = useState("");
  const [editing, edit] = useState<string>();
  const [inline, setInline] = useState(false);
  const drag = useRef("");
  const cancel = useRef(false);
  const anchor = useRef(selection[0] ?? "E2");
  const grid = useRef<HTMLDivElement>(null);
  const pages = sheets.map((item) => ({ sheet: item, values: fixed(plan.book, item.name) }));
  const activePage = pages.find((p) => p.sheet === sheet);
  if (!activePage) {
    throw new Error("Missing worksheet");
  }
  const page = activePage;
  const { values } = page;
  const positions = useRef(new Map<string, { left: number; top: number }>());
  const destination = useRef("");
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) {
      return;
    }
    const saved = positions.current;
    const previous = saved.get(sheet.name);
    el.scrollTop = previous?.top ?? 0;
    el.scrollLeft = previous?.left ?? 0;
    if (destination.current) {
      el.querySelector(`[data-address="${destination.current}"]`)?.scrollIntoView({
        block: "center",
        inline: "nearest",
      });
      destination.current = "";
    }
    anchor.current =
      el.querySelector('[aria-selected="true"]')?.getAttribute("data-address") ?? "A1";
    return () => {
      saved.set(sheet.name, { left: el.scrollLeft, top: el.scrollTop });
    };
  }, [sheet.name]);
  const display = displayTools !== undefined;
  useLayoutEffect(() => {
    if (!display || !grid.current) {
      return;
    }
    const el = grid.current;
    const observer = new ResizeObserver(() => {
      el.querySelector("[data-selection]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [display]);
  const id = selection[0] ?? "E2";
  const cell = values.get(id);
  const areas = byCell(sheet.ranges);
  const match = areas.get(id);
  const current =
    selection.length === 1 ? match : sheet.ranges.find((area) => area.ref === bounds(selection));
  const outline = sheet.ranges.find((r) => r.id === hovered) ?? current;
  const label = caption(plan.book, id, sheet.name);
  const formula = cell?.formula ?? label ?? sheet.notes[id] ?? "";
  const text = cell?.text ?? label ?? scratch(id, page, pages);
  const ctx = { sheet, values, page, pages, selected: selection, current, pick, save };
  const protection = lockedMessage(id, { areas, values }, plan, sheet.name);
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
    const target = resolveRef(ref, { sheet, values }, pages);
    if (!target) {
      return;
    }
    const ids = cells(target.id);
    if (ids.length === 0) {
      return;
    }
    if (target.page.sheet.name !== sheet.name) {
      destination.current = ids[0] ?? "";
      switchTab(target.page.sheet.name, ids);
      return;
    }
    const first = ids[0] ?? id;
    anchor.current = first;
    setSelection(ids);
    setDirectory(false);
    warn("");
    if (sheet.name === "Forecast") {
      sampleSelection(first, plan);
    }
    grid.current
      ?.querySelector(`[data-address="${first}"]`)
      ?.scrollIntoView({ block, inline: "nearest" });
  }
  function switchTab(name: string, ids?: string[]) {
    setDirectory(false);
    warn("");
    activate(name, ids);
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
        plan.change(monthIndex(sheet.name, id), cell.driver, n);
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
      .map((key) => lockedMessage(key, { areas, values }, plan, sheet.name))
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
    const marker = visible && range?.block !== true && range?.ref.split(":")[0] === key;
    const title = caption(plan.book, key, sheet.name);
    const value = data?.text ?? title ?? scratch(key, page, pages);
    const style = sheet.formats[key];
    const heading = key.startsWith("A") || (r === 1 && title !== undefined);
    const canType =
      title === undefined &&
      (!data || data.driver !== undefined) &&
      range?.locked !== true &&
      !(data?.driver && plan.locked(data.driver));
    const special = sheet.name === "Forecast" && [2, 6, 11].includes(r) && key.charCodeAt(0) <= 71;
    const numeric =
      !heading && Boolean(value) && !Number.isNaN(Number(value.replaceAll(/[$,%]/gu, "")));
    const summary = data ? `${period(monthIndex(sheet.name, key))} ${data.name}` : value;
    return (
      <div
        key={key}
        data-address={key}
        role="gridcell"
        aria-label={`${key} ${summary}${range ? ` ${range.name}` : ""}${range?.locked === true ? " locked" : ""}`}
        title={
          visible && range
            ? `${range.name} · ${range.ref}${range.locked ? " · Locked" : ""}`
            : value
        }
        aria-selected={selection.includes(key)}
        className={cn(
          "relative flex min-w-0 items-center border-r border-b border-line-faint px-2.5 text-chart-body hover:bg-hover",
          key.startsWith("A") &&
            "@min-[506px]/sheet:sticky @min-[506px]/sheet:left-9 @min-[506px]/sheet:z-3 @min-[506px]/sheet:bg-card",
          key.startsWith("A") && (special || r === 1) && "@min-[506px]/sheet:bg-sunken",
          key.startsWith("A") &&
            selection.includes(key) && [
              "@min-[506px]/sheet:border-l-2 @min-[506px]/sheet:border-l-water-deep @min-[506px]/sheet:bg-selected",
              !selection.includes(`A${String(r - 1)}`) &&
                "@min-[506px]/sheet:border-t-2 @min-[506px]/sheet:border-t-water-deep",
              !selection.includes(`A${String(r + 1)}`) &&
                "@min-[506px]/sheet:border-b-2 @min-[506px]/sheet:border-b-water-deep",
              !selection.some((entry) => entry.startsWith("B")) &&
                "@min-[506px]/sheet:border-r-2 @min-[506px]/sheet:border-r-water-deep",
            ],
          !heading && "justify-end",
          r === 1 && title !== undefined && "bg-sunken/70 font-semibold",
          special && "bg-sunken/40 font-semibold",
          data?.driver && "bg-good-bg/50 text-good",
          data?.kind === "Connected" && "text-info",
          cell?.refs.includes(key) === true && "bg-selected",
          numeric && "tabular-nums",
          style?.bold === true && "font-bold",
          style?.italic === true && "italic",
          sheet.name === "Forecast" &&
            r === 14 &&
            key.charCodeAt(0) <= 68 &&
            "bg-sunken/60 text-fg-2",
          sheet.name === "Forecast" && key === "A19" && "text-fg-3",
          sheet.name === "Forecast" && key === "E1" && "border-l border-line-strong",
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
          hover(range?.id);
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
        {marker &&
          (range.locked ? (
            <LockKeyhole
              aria-hidden
              size={11}
              strokeWidth={1.65}
              className="mr-auto shrink-0 text-fg-3"
            />
          ) : (
            <span
              aria-hidden
              className={cn(
                "mr-auto h-3 w-0.5 shrink-0 rounded-full bg-current opacity-55",
                tone(kind(range, values, sheet)),
              )}
            />
          ))}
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
            className={cn("truncate", marker && "ml-1", canType ? "cursor-text" : "cursor-default")}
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
          ranges={sheets.flatMap((item) =>
            item.ranges.map((a) => ({ ...a, ref: `${item.name}!${a.ref}` })),
          )}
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
        <section
          className={cn(
            "flex min-w-0 flex-col overflow-hidden bg-card",
            displayTools !== undefined && "@container/sheet",
          )}
        >
          <div className="relative flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-b px-2">
            {actions}
            {displayTools}
            {actions === undefined && (
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={ask}
                className="aria-pressed:bg-selected"
                onClick={toggleAsk}
              >
                <MessageCircle />
                Ask
              </Button>
            )}
            {actions !== undefined && <div className="mx-1 h-5 border-r" />}
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Bold"
              title="Bold · Publishes automatically"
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
              title="Italic · Publishes automatically"
              aria-pressed={Boolean(sheet.formats[id]?.italic)}
              className="aria-pressed:bg-selected"
              onClick={() => {
                format("italic");
              }}
            >
              <Italic />
            </Button>
            <div className="mx-1 h-5 border-r" />
            <Button
              size="sm"
              variant="ghost"
              title={visible ? "Hide ranges" : "Show ranges"}
              onClick={toggle}
            >
              {visible ? <Eye /> : <EyeOff />}
              <span className="@max-[576px]/sheet:sr-only">
                {visible ? "Hide ranges" : "Show ranges"}
              </span>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              title={current ? "Edit range" : "Define range"}
              onClick={rangeDialog}
            >
              <Scan />
              <span className="@max-[485px]/sheet:sr-only">
                {current ? "Edit range" : "Define range"}
              </span>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto"
              title="Named ranges"
              onClick={() => {
                panel(true);
              }}
            >
              <List />
              <span className="@max-[692px]/sheet:sr-only">Named ranges</span>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="aria-pressed:bg-selected"
              title="Inspector"
              aria-pressed={inspected}
              onClick={() => {
                setDirectory(false);

                inspect(!inspected);
              }}
            >
              <PanelRight />
              <span className="@max-[760px]/sheet:sr-only">Inspector</span>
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
                className="flex max-w-[42%] shrink-0 items-center gap-1.5 text-xs text-fg-2 hover:text-foreground"
              >
                {current.locked && <LockKeyhole size={12} aria-label="Locked" />}
                <span className="truncate">{current.name}</span>
                <span className="shrink-0 text-fg-3">{current.ref}</span>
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
            aria-label={sheet.name}
            onPointerLeave={() => {
              hover(undefined);
            }}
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
            className="relative min-h-0 flex-1 scroll-pt-[26px] scroll-pl-9 overflow-auto outline-none [container-type:inline-size] @min-[506px]/sheet:scroll-pl-[198px]"
          >
            <div
              className="isolate grid select-none"
              style={{
                gridTemplateColumns:
                  displayTools !== undefined
                    ? `36px 162px repeat(${String(columns.length - 1)}, minmax(clamp(100px, calc((100cqw - 198px) / ${sheet.name === "Forecast" ? "6" : "4"}), 144px), 1fr))`
                    : `36px 180px repeat(${String(columns.length - 1)}, minmax(clamp(112px, calc((100cqw - 216px) / 6), 144px), 1fr))`,
                gridTemplateRows: `26px ${rows.map((r) => (sheet.name === "Forecast" && [7, 10, 13, 18].includes(r) ? "22px" : "30px")).join(" ")}`,
              }}
            >
              <div className="sticky top-0 left-0 z-20 border-r border-b bg-sunken" />
              {columns.map((c) => (
                <span
                  key={c}
                  className={cn(
                    "sticky top-0 z-10 flex items-center justify-center border-r border-b bg-sunken text-xs text-fg-3",
                    c === "A" && "@min-[506px]/sheet:left-9 @min-[506px]/sheet:z-15",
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
              {visible && outline && (
                <div
                  aria-hidden
                  style={position(outline.ref)}
                  className={cn(
                    "pointer-events-none z-1 border border-current/35",
                    tone(kind(outline, values, sheet)),
                  )}
                />
              )}
              <div
                data-selection=""
                style={position(bounds(selection))}
                className="pointer-events-none z-2 border-2 border-water-deep bg-selected/15"
              />
            </div>
          </div>
          {displayTools === undefined && (
            <div className="flex h-9 shrink-0 items-center gap-3 border-t bg-card px-2 text-xs whitespace-nowrap text-fg-2">
              <nav
                className="flex h-full min-w-0 items-center overflow-x-auto"
                aria-label="Worksheets"
              >
                {sheets.map((item) => (
                  <button
                    key={item.name}
                    type="button"
                    aria-pressed={item.name === sheet.name}
                    className="h-full border-b-2 border-transparent px-3 font-medium hover:bg-hover aria-pressed:border-water-deep aria-pressed:bg-selected aria-pressed:text-info"
                    onClick={() => {
                      switchTab(item.name);
                    }}
                  >
                    {item.name}
                  </button>
                ))}
              </nav>
              <Button
                size="icon-sm"
                variant="ghost"
                title="Add worksheet"
                aria-label="Add worksheet"
                onClick={() => {
                  warn("");
                  setDirectory(false);
                  addSheet();
                }}
              >
                <Plus />
              </Button>
              <span className="ml-auto">
                {selection.length > 1
                  ? `${String(selection.length)} cells`
                  : protection
                    ? "Read only"
                    : "Editable"}
              </span>
              <span className="hidden border-l pl-4 lg:block" aria-live="polite">
                Q1 net revenue{" "}
                <strong className="ml-1 text-foreground">{money(quarter(plan.book, 0))}</strong>
              </span>
            </div>
          )}
        </section>
        {inspected && (
          <Inspector
            ctx={ctx}
            directory={directory}
            setDirectory={setDirectory}
            close={() => {
              inspect(false);
            }}
            edit={rangeDialog}
            text={text}
            formula={formula}
          />
        )}
        <FloatingAsk
          open={ask}
          plan={plan}
          ctx={ctx}
          text={text}
          close={toggleAsk}
          inspected={inspected}
        />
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
