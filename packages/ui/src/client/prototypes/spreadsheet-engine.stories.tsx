// PROTOTYPE #273. Compare the native editor against Spreadsheet models in Storybook.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ChevronRight, RefreshCw, History } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { AddTab, Sources } from "./spreadsheet/tabs.tsx";
import { Bird } from "../brand/bird.tsx";
import type { Editor } from "./spreadsheet/engine.ts";

function ConnectedPlan() {
  const host = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<Editor>();
  const [latest, setLatest] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const container = host.current;
    if (!container) {
      return;
    }
    const lifecycle = new AbortController();
    let engine: Editor | undefined;
    const observer = new ResizeObserver(() => {
      if (!container.clientWidth || !container.clientHeight) {
        return;
      }
      observer.disconnect();
      void import("./spreadsheet/engine.ts")
        .then(async ({ mount }) => {
          lifecycle.signal.throwIfAborted();
          engine = mount(container);
          await engine.protectedSheet;
          if (!lifecycle.signal.aborted) {
            setEditor(engine);
          }
        })
        .catch((cause: unknown) => {
          if (!lifecycle.signal.aborted) {
            setError(String(cause));
          }
        });
    });
    observer.observe(container);
    return () => {
      lifecycle.abort();
      observer.disconnect();
      engine?.dispose();
    };
  }, []);
  function refresh() {
    if (editor?.refresh(!latest) === true) {
      setLatest(!latest);
    } else {
      setError("Could not refresh the sample range.");
    }
  }
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground tabular-nums">
      <header className="flex h-13 shrink-0 items-center gap-2 border-b px-3 text-sm">
        <Bird followsPointer />
        <span className="hidden font-semibold lg:block">Acme</span>
        <ChevronRight size={14} className="hidden text-fg-3 lg:block" />
        <span className="hidden lg:block">Models</span>
        <ChevronRight size={14} className="hidden text-fg-3 lg:block" />
        <h1 className="truncate font-semibold">Operating plan</h1>
        <span className="hidden text-xs text-fg-3 md:block">Sample data</span>
        <div className="ml-auto flex items-center gap-3 text-xs">
          <span className="hidden items-center gap-1.5 text-fg-2 xl:flex">
            <span className="size-2 rounded-full bg-info" />
            Actuals
            <span className="ml-2 size-2 rounded-full bg-good" />
            Inputs
          </span>
          <span className="hidden h-5 border-r xl:block" />
          <span aria-live="polite" className="hidden text-fg-2 md:block">
            {latest ? "Dec revenue +$15,000" : ""}
          </span>
          {editor && <Sources editor={editor} latest={latest} />}
          <Button variant="outline" size="sm" disabled={!editor} onClick={refresh}>
            {latest ? <History /> : <RefreshCw />}
            {latest ? "Restore sample" : "Refresh sample"}
          </Button>
        </div>
      </header>
      <main className="relative min-h-0 flex-1">
        <div ref={host} className="absolute inset-0 [&_section[data-range-selector]]:pl-12!" />
        {editor && <AddTab editor={editor} latest={latest} />}
        {(!editor || error) && (
          <div
            role="status"
            className="absolute inset-0 grid place-items-center bg-background text-sm text-fg-2"
          >
            {error || "Opening operating plan…"}
          </div>
        )}
      </main>
    </div>
  );
}
const meta = {
  title: "Prototypes/Spreadsheet engine",
  component: ConnectedPlan,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof ConnectedPlan>;
export default meta;
export const Connected: StoryObj<typeof meta> = {};
