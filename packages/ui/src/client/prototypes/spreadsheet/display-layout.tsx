// Storybook-only layouts. Keep the same worksheet and display in each comparison.
import { GripVertical } from "lucide-react";
import { useState, type ReactNode } from "react";

interface LayoutProps {
  sheet: ReactNode;
  display: ReactNode;
}
export function SideBySide({ sheet, display }: LayoutProps): ReactNode {
  const [split, resize] = useState(58);
  function move(next: number) {
    resize(Math.min(67, Math.max(36, Math.round(next))));
  }
  return (
    <div
      className="grid min-h-0 flex-1"
      style={{ gridTemplateColumns: `${String(split)}% 0 minmax(0,1fr)` }}
    >
      {sheet}
      <div
        role="separator"
        tabIndex={0}
        aria-label="Resize sheet and display"
        aria-valuemin={36}
        aria-valuemax={67}
        aria-valuenow={split}
        aria-orientation="vertical"
        className="group relative z-20 flex w-3 -translate-x-1/2 touch-none items-center justify-center cursor-col-resize outline-none"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const rect = e.currentTarget.parentElement?.getBoundingClientRect();
          if (rect && e.currentTarget.hasPointerCapture(e.pointerId)) {
            move(((e.clientX - rect.left) * 100) / rect.width);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            move(split + (e.key === "ArrowLeft" ? -2 : 2));
          }
        }}
        onDoubleClick={() => {
          resize(58);
        }}
      >
        <div className="absolute h-full w-px bg-border group-hover:w-0.5 group-hover:bg-water-deep group-focus-visible:bg-water-deep" />
        <span className="relative rounded-full border bg-card py-2 text-fg-3 group-hover:text-info group-focus-visible:ring-2 group-focus-visible:ring-water-deep">
          <GripVertical size={12} />
        </span>
      </div>
      {display}
    </div>
  );
}
export function Stacked({ sheet, display }: LayoutProps): ReactNode {
  return (
    <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_minmax(0,49%)] divide-y">
      {sheet}
      {display}
    </div>
  );
}
export function FullTab({
  sheet,
  display,
  results,
}: { results: boolean } & LayoutProps): ReactNode {
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]">
      {results ? display : sheet}
    </div>
  );
}
