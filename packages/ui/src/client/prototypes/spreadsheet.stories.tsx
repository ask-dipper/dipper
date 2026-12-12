// PROTOTYPE for #273. Should an editable model open as a sheet, a guided model, or an app?
// Compare on one Storybook canvas with ?variant=A, B or C. Everything stays in memory.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ChevronLeft, ChevronRight, Database, RefreshCw, RotateCcw, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Bird } from "../brand/bird.tsx";
import { Spreadsheet, Model, type PlanProps } from "./spreadsheet/grid.tsx";
import { initial, model, money, quarter, type Inputs } from "./spreadsheet/plan.ts";
import { Presentation } from "./spreadsheet/presentation.tsx";

type Variant = "A" | "B" | "C";
const names = { A: "Spreadsheet", B: "Model inspector", C: "Presentation" };
function initialView(fallback: Variant) {
  const value = new URLSearchParams(window.location.search).get("variant");
  return value === "A" || value === "B" || value === "C" ? value : fallback;
}
function Switcher({ view, show }: { view: Variant; show: (next: Variant) => void }) {
  const prev: Record<Variant, Variant> = { A: "C", B: "A", C: "B" };
  const next: Record<Variant, Variant> = { A: "B", B: "C", C: "A" };
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (
        e.target instanceof HTMLElement &&
        e.target.closest("input,textarea,[contenteditable],table")
      ) {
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
      className="fixed bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full bg-primary p-1.5 text-sm text-primary-foreground shadow-panel"
    >
      <button
        type="button"
        aria-label="Previous variant"
        className="rounded-full p-2 hover:bg-card/15"
        onClick={() => {
          show(prev[view]);
        }}
      >
        <ChevronLeft size={17} />
      </button>
      <span className="w-44 text-center font-medium" aria-live="polite">
        {view} · {names[view]}
      </span>
      <button
        type="button"
        aria-label="Next variant"
        className="rounded-full p-2 hover:bg-card/15"
        onClick={() => {
          show(next[view]);
        }}
      >
        <ChevronRight size={17} />
      </button>
    </nav>
  );
}
const start = { inputs: initial, refreshed: false };
function OperatingPlan({ first }: { first: Variant }) {
  const [view, setView] = useState(() => initialView(first));
  const [history, setHistory] = useState<(typeof start)[]>([]);
  const [{ col, row }, setCell] = useState({ col: 3, row: 0 });
  const current = history.at(-1) ?? start;
  const book = model(current.inputs, current.refreshed);
  function show(next: Variant) {
    const url = new URL(window.location.href);
    url.searchParams.set("variant", next);
    window.history.replaceState(window.history.state, "", url);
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
    change: (c, driver, value) => {
      setHistory((list) => {
        const state = list.at(-1) ?? start;
        const inputs = state.inputs.map((entry, i): Inputs =>
          i === c - 3 ? { ...entry, [driver]: value } : entry,
        );
        return [...list, { ...state, inputs }];
      });
    },
  };
  return (
    <div className="min-h-screen bg-background pb-24 text-foreground tabular-nums">
      <header className="flex h-14 items-center gap-3 border-b bg-card px-6 text-sm">
        <Bird followsPointer />
        <span className="font-semibold">Acme</span>
        <ChevronRight className="text-fg-3" size={14} />
        Models
        <ChevronRight className="text-fg-3" size={14} />
        Operating plan
        <span className="ml-auto text-xs text-fg-3">Prototype · Sample data</span>
      </header>
      <main className="mx-auto max-w-[1480px] px-6 pt-6">
        <div className="mb-5 flex flex-wrap items-center gap-3">
          <div className="mr-auto">
            <h1 className="text-2xl font-semibold tracking-tight">Operating plan</h1>
            <p className="mt-1 text-sm text-fg-2">
              {view === "C"
                ? "Adjust a month to see how the quarter changes."
                : "Oct 2026 – Mar 2027 · USD"}
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            disabled={!history.length}
            onClick={() => {
              setHistory((list) => list.slice(0, -1));
            }}
          >
            <Undo2 />
            Undo
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={!history.length}
            onClick={() => {
              setHistory([]);
            }}
          >
            <RotateCcw />
            Reset
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={current.refreshed}
            onClick={() => {
              setHistory((list) => [...list, { ...(list.at(-1) ?? start), refreshed: true }]);
            }}
          >
            {current.refreshed ? <Database /> : <RefreshCw />}
            {current.refreshed ? "Actuals refreshed" : "Refresh sample actuals"}
          </Button>
        </div>
        {view === "A" && <Spreadsheet {...plan} />}
        {view === "B" && <Model {...plan} />}
        {view === "C" && (
          <Presentation
            plan={plan}
            open={() => {
              show("A");
            }}
          />
        )}
        <footer
          className="mt-4 flex flex-wrap justify-between gap-2 text-xs text-fg-2"
          aria-live="polite"
        >
          <span>
            {current.refreshed
              ? "December net revenue rose from $940,000 to $955,000."
              : "Actuals through December · Changes stay in this preview"}
          </span>
          <span>
            Q1 net revenue{" "}
            <strong className="ml-1 text-foreground">{money(quarter(book, 0))}</strong>
          </span>
        </footer>
      </main>
      <Switcher view={view} show={show} />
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
