import { ArrowLeft, X } from "lucide-react";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useStillPage } from "../../chat/expand.ts";
import { useDocks } from "../../chat/width.tsx";
import { InspectionTabs, type Inspector } from "../../inspection.tsx";
import { FactualOverview } from "./overview.tsx";

export function ContextSidebar({ viewer, id }: { viewer: Inspector; id: string }): ReactNode {
  const ref = useRef<HTMLElement>(null);
  const room = useDocks();
  useStillPage(!room);
  useLayoutEffect(() => {
    const before = document.activeElement;
    ref.current?.focus({ preventScroll: true });
    return () => {
      if (before instanceof HTMLElement && before.isConnected) {
        before.focus({ preventScroll: true });
      }
    };
  }, []);
  const size = room
    ? "sticky top-(--chrome) h-[calc(100dvh-var(--chrome))] w-[min(400px,100vw-320px)] shadow-panel"
    : "fixed inset-x-0 top-(--chrome) bottom-0 z-20";
  return (
    <aside
      aria-label="Object context"
      ref={ref}
      tabIndex={-1}
      className={`flex min-w-0 shrink-0 flex-col border-l bg-card outline-none ${size}`}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented) {
          e.stopPropagation();
          viewer.close();
        }
      }}
    >
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line-faint px-3">
        {viewer.previous !== undefined && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Previous context"
            onClick={viewer.previous}
          >
            <ArrowLeft />
          </Button>
        )}
        <InspectionTabs />
        <Button
          size="icon-sm"
          variant="ghost"
          className="ml-auto"
          aria-label="Close context"
          onClick={viewer.close}
        >
          <X />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5" key={id}>
        <FactualOverview id={id} inspect={viewer.follow} ask={viewer.ask} />
      </div>
    </aside>
  );
}
