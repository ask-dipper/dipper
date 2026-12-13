// PROTOTYPE for #273. How do named ranges and locks work in a freeform sheet and its app?
// Compare on one Storybook canvas with ?variant=A, B or C. Everything stays in memory.
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  ChevronLeft,
  ChevronRight,
  Database,
  Minimize2,
  Maximize2,
  RefreshCw,
  RotateCcw,
  Undo2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Bird } from "../brand/bird.tsx";
import { editSheet, type Revision } from "./spreadsheet/revisions.ts";
import { Review, type Snapshot } from "./spreadsheet/draft.tsx";
import { DisplayWorkspace, displaySample, displayNames } from "./spreadsheet/display.tsx";
import { Spreadsheet, type SheetProps } from "./spreadsheet/grid.tsx";
import { address, model, type PlanProps } from "./spreadsheet/plan.ts";
import { Presentation } from "./spreadsheet/presentation.tsx";
import { cells, start, type SheetState } from "./spreadsheet/ranges.ts";

type Variant = "A" | "B" | "C";
const names = { A: "Sheet", B: "Sheet + inspector", C: "Q1 outlook" };
function initialView(fallback: Variant) {
  const value = new URLSearchParams(window.location.search).get("variant");
  return value === "A" || value === "B" || value === "C" ? value : fallback;
}
function Switcher({
  view,
  show,
  display,
}: {
  view: Variant;
  show: (next: Variant) => void;
  display: boolean;
}) {
  const prev: Record<Variant, Variant> = { A: "C", B: "A", C: "B" };
  const next: Record<Variant, Variant> = { A: "B", B: "C", C: "A" };
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (
        e.target instanceof HTMLElement &&
        e.target.closest(
          "input,textarea,[contenteditable],table,[role=grid],[role=separator],[role=slider]",
        )
      ) {
        return;
      }
      if ((display && window.innerWidth < 900) || document.querySelector('[role="dialog"]')) {
        return;
      }
      if (e.metaKey || e.altKey || e.ctrlKey || e.shiftKey) {
        return;
      }
      if (e.key === "ArrowLeft") {
        show(prev[view]);
      }
      if (e.key === "ArrowRight") {
        show(next[view]);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  });
  return (
    <nav
      aria-label="Compare prototypes"
      className={`flex shrink-0 items-center rounded-full bg-primary p-0.5 text-xs text-primary-foreground ${display ? "fixed bottom-12 left-1/2 z-30 -translate-x-1/2 shadow-lg max-[900px]:hidden" : ""}`}
    >
      <button
        type="button"
        aria-label="Previous variant"
        className="rounded-full p-1.5 hover:bg-card/15"
        onClick={() => {
          show(prev[view]);
        }}
      >
        <ChevronLeft size={17} />
      </button>
      <span className="w-36 text-center max-md:w-6 font-medium" aria-live="polite">
        {view}
        <span className="max-md:hidden"> · {display ? displayNames[view] : names[view]}</span>
      </span>
      <button
        type="button"
        aria-label="Next variant"
        className="rounded-full p-1.5 hover:bg-card/15"
        onClick={() => {
          show(next[view]);
        }}
      >
        <ChevronRight size={17} />
      </button>
    </nav>
  );
}
function OperatingPlan({
  first,
  inDipper = false,
  display = false,
}: {
  first: Variant;
  inDipper?: boolean;
  display?: boolean;
}) {
  const initial = display ? displaySample : start;
  const firstSheet = display ? "Assumptions" : "Forecast";
  const [inspected, inspect] = useState(false);
  const [framed, setFramed] = useState(inDipper);
  const [view, setView] = useState(() => initialView(first));
  const [baseline, setBaseline] = useState<Snapshot>(initial);
  const [history, setHistory] = useState<Revision[]>([]);
  const [{ col, row }, setCell] = useState({ col: 3, row: 4 });
  const [active, setActive] = useState(firstSheet);
  const [selections, selectCells] = useState<Record<string, string[]>>({});
  const [resetKey, reset] = useState(0);
  const [visible, toggle] = useState(true);
  const revision = history.at(-1) ?? { published: baseline, draft: baseline };
  const { published, draft: current } = revision;
  const sheet = current.sheets.find((s) => s.name === active) ?? current.sheets[0];
  if (!sheet) {
    throw new Error("Missing sample sheet");
  }
  const selection =
    selections[sheet.name] ??
    (sheet.name === "Scorecard"
      ? cells("A1:D26")
      : [{ Forecast: "E6", Actuals: "B2", Assumptions: "B2", Scratch: "B3" }[sheet.name] ?? "A1"]);
  function activate(name: string, ids?: string[]) {
    setActive(name);
    if (ids) {
      selectCells((prev) => ({ ...prev, [name]: ids }));
    }
  }
  function change(update: (previous: Revision) => Revision) {
    setHistory((list) => [
      ...list,
      update(list.at(-1) ?? { published: baseline, draft: baseline }),
    ]);
  }
  function finish(snapshot: Snapshot) {
    setBaseline(snapshot);
    setHistory([]);
  }
  function save(next: SheetState) {
    const entry = editSheet(revision, next);
    change((prev) => (prev === revision ? entry : editSheet(prev, next)));
    const live = entry.published.sheets.find((s) => s.name === next.name);
    const old = current.sheets.find((s) => s.name === next.name);
    return Object.entries(next.notes).some(
      ([id, value]) => old?.notes[id] !== value && live?.notes[id] !== value,
    )
      ? "draft"
      : "published";
  }
  const book = model(current.inputs, current.refreshed);
  function show(next: Variant) {
    const url = new URL(window.location.href);
    url.searchParams.set("variant", next);
    window.history.replaceState(window.history.state, "", url);
    if (!display && view === "C") {
      activate("Forecast", [address(col, row)]);
    }
    setView(next);
    if (next === "C" && col < 3) {
      setCell({ col: 3, row: 1 });
    }
  }
  const plan: PlanProps = {
    book,
    col,
    row,
    select: (c, r) => {
      setCell({ col: c, row: r });
    },
    locked: (driver) =>
      current.sheets
        .flatMap((s) => s.ranges)
        .some(
          (a) =>
            a.id ===
              { growth: "growth_rate", cost: "cost_rate", spend: "marketing_budget" }[driver] &&
            a.locked,
        ),
    change: (c, driver, value) => {
      if (plan.locked(driver)) {
        return;
      }
      change(({ draft: state, published: live }) => {
        const inputs = state.inputs.map((entry, i) =>
          i === c - 3 ? { ...entry, [driver]: value } : entry,
        );
        return { published: live, draft: { ...state, inputs } };
      });
    },
  };
  const embedded = framed && view !== "C";
  const actions = (
    <div className="flex shrink-0 items-center gap-1">
      <Review
        base={published}
        draft={current}
        publish={() => {
          finish(current);
        }}
        discard={() => {
          finish(published);
        }}
      />
      <Button
        variant="ghost"
        size="sm"
        title="Undo"
        disabled={!history.length}
        onClick={() => {
          setHistory((list) => list.slice(0, -1));
        }}
      >
        <Undo2 />
        <span className={embedded ? "sr-only" : "max-lg:sr-only"}>Undo</span>
      </Button>
      <Button
        variant="ghost"
        size="sm"
        title="Reset sample"
        disabled={!history.length && published === initial}
        onClick={() => {
          finish(initial);
          setActive(firstSheet);
          inspect(false);
          selectCells({});
          reset((n) => n + 1);
          toggle(true);
          setCell({ col: 3, row: 4 });
        }}
      >
        <RotateCcw />
        <span className={embedded ? "sr-only" : "max-lg:sr-only"}>Reset</span>
      </Button>
      {!display && (
        <Button
          size="sm"
          variant="secondary"
          title="Refresh sample actuals"
          disabled={current.refreshed}
          onClick={() => {
            change((prev) => ({ ...prev, draft: { ...prev.draft, refreshed: true } }));
          }}
        >
          {current.refreshed ? <Database /> : <RefreshCw />}
          <span className={embedded ? "sr-only" : "max-sm:sr-only"}>
            {current.refreshed ? "Actuals refreshed" : "Refresh sample actuals"}
          </span>
        </Button>
      )}
      {!display && view !== "C" && (
        <Button
          variant="ghost"
          size="sm"
          title={embedded ? "Fullscreen sheet" : "Show Dipper navigation"}
          onClick={() => {
            setFramed(!framed);
          }}
        >
          {embedded ? <Maximize2 /> : <Minimize2 />}
          <span className={embedded ? "sr-only" : "max-lg:sr-only"}>
            {embedded ? "Fullscreen sheet" : "Show Dipper"}
          </span>
        </Button>
      )}
    </div>
  );
  const grid: SheetProps = {
    plan,
    actions: embedded ? actions : undefined,
    outlook: () => {
      show("C");
    },
    sheet,
    sheets: current.sheets,
    activate,
    addSheet: () => {
      const name = `Sheet${String(current.sheets.length - 3)}`;
      const empty: SheetState = { name, ranges: [], notes: {}, formats: {} };
      const append = (state: Snapshot) => ({ ...state, sheets: [...state.sheets, empty] });
      change((prev) => ({ published: append(prev.published), draft: append(prev.draft) }));
      activate(name, ["A1"]);
    },
    inspected: display ? inspected : view === "B",
    inspect: display
      ? inspect
      : (open) => {
          show(open ? "B" : "A");
        },
    selection,
    setSelection: (ids) => {
      activate(sheet.name, ids);
    },
    visible,
    toggle: () => {
      toggle((v) => !v);
    },
    save,
  };
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground tabular-nums">
      {!embedded && (
        <header className="flex shrink-0 items-center gap-2 border-b bg-card px-4 py-2 text-sm">
          <Bird followsPointer />
          <span className="hidden font-semibold lg:block">Acme</span>
          <ChevronRight className="hidden text-fg-3 lg:block" size={14} />
          <span className="hidden lg:block">Models</span>
          <ChevronRight className="hidden text-fg-3 lg:block" size={14} />
          <h1 className="truncate font-semibold">Operating plan</h1>
          <span className="hidden text-xs text-fg-3 xl:block">Prototype · Sample data</span>
          <div className="ml-auto">{actions}</div>
          {!display && <div className="mx-1 h-5 border-r" />}
          <Switcher view={view} show={show} display={display} />
        </header>
      )}
      <main className="min-h-0 flex-1 overflow-auto">
        {display && (
          <DisplayWorkspace
            key={resetKey}
            grid={grid}
            view={view}
            show={show}
            published={published}
          />
        )}
        {!display && view !== "C" && <Spreadsheet key={resetKey} {...grid} />}
        {!display && view === "C" && (
          <div className="mx-auto max-w-[1640px] p-5">
            <Presentation
              plan={plan}
              open={() => {
                show("A");
              }}
            />
          </div>
        )}
      </main>
    </div>
  );
}
const meta = {
  title: "Prototypes/Spreadsheet models",
  component: OperatingPlan,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof OperatingPlan>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Sheet: Story = { args: { first: "A" } };
export const Inspector: Story = { args: { first: "B" } };
export const Outlook: Story = { args: { first: "C" } };

export const InDipper: Story = { args: { first: "B", inDipper: true } };

export const Display: Story = { args: { first: "A", display: true } };
