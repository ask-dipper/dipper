import type { HomeWindow } from "@dipper/core/browser";
import { Maximize2Icon, XIcon } from "lucide-react";
import { motion } from "motion/react";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { startHandoff } from "../../data/dataset-cache.ts";
import { navigate } from "../../navigation/router.tsx";
import { titleOf, useDesk } from "./desk.ts";
import { follow } from "./drag.ts";
import {
  fitted,
  pull,
  roomy,
  useGrow,
  usePanelFocus,
  zoomOf,
  type Frame,
  type Stage,
} from "./frames.ts";
import { AppIcon } from "./icons.tsx";
import type { Surface } from "./surfaces.ts";

const Content = lazy(async () => import("./window-content.tsx"));
const EDGES = [
  ["n", "inset-x-3 -top-1 h-2.5 cursor-ns-resize"],
  ["s", "inset-x-3 -bottom-1 h-2.5 cursor-ns-resize"],
  ["w", "inset-y-3 -left-1 w-2.5 cursor-ew-resize"],
  ["e", "inset-y-3 -right-1 w-2.5 cursor-ew-resize"],
  ["nw", "-top-1 -left-1 size-4 cursor-nwse-resize"],
  ["se", "-right-1 -bottom-1 size-5 cursor-nwse-resize"],
  ["ne", "-top-1 -right-1 size-4 cursor-nesw-resize"],
  ["sw", "-bottom-1 -left-1 size-4 cursor-nesw-resize"],
] as const;
const STEP: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-24, 0],
  ArrowRight: [24, 0],
  ArrowUp: [0, -24],
  ArrowDown: [0, 24],
};

interface Props extends Stage {
  readonly open: Extract<Surface, { kind: "app" }>;
}
function useFrame({ area, open: { source } }: Props) {
  const { desktop, edit, scale } = useDesk();
  const match = (box: HomeWindow): boolean =>
    box.kind === source.kind && box.target === source.target;
  const [frame, place] = useState<Frame>(() => desktop.layout.windows.find(match) ?? roomy(area));
  const [preview, show] = useState<Frame>();
  const active = useRef<AbortController | undefined>(undefined);
  useEffect(
    () => () => {
      active.current?.abort();
    },
    [],
  );
  const box = fitted(preview ?? frame, area);
  function save(next: Frame): void {
    const fit = fitted(next, area);
    place(fit);
    if (desktop.canSave) {
      edit({ op: "window", box: { ...source, ...fit } });
    }
  }
  function start(event: PointerEvent<HTMLElement>, edge: string): void {
    if (event.button !== 0 || !event.isPrimary) {
      return;
    }
    const { clientX, clientY } = event;
    const move = ({ x, y }: { x: number; y: number }): Frame =>
      pull(box, area, edge, Math.round((x - clientX) / scale), Math.round((y - clientY) / scale));
    active.current?.abort();
    active.current = follow(event, {
      moved: (p) => {
        show(move(p));
      },
      end: (p) => {
        show(undefined);
        if (p) {
          save(move(p));
        }
      },
    });
  }
  function key(event: KeyboardEvent<HTMLElement>): void {
    const step = STEP[event.key];
    if (!event.altKey || !step || event.currentTarget !== event.target) {
      return;
    }
    event.preventDefault();
    save(pull(box, area, event.shiftKey ? "se" : "move", ...step));
  }
  return { start, key, box, moving: preview !== undefined };
}

interface BarProps {
  readonly source: Props["open"]["source"];
  readonly start: ReturnType<typeof useFrame>["start"];
  readonly path: string | undefined;
}
function WindowBar({ source, start, path }: BarProps): ReactNode {
  const desk = useDesk();
  const title = titleOf(desk, source);
  return (
    <div className="flex h-12 shrink-0 items-center gap-1 rounded-t-card border-b bg-card px-2">
      <div
        className="flex h-full min-w-0 grow cursor-move touch-none items-center gap-2 px-1.5 select-none"
        onPointerDown={(event) => {
          start(event, "move");
        }}
      >
        <AppIcon item={source} className="size-7" />
        <h2 className="truncate text-body font-semibold">{title}</h2>
      </div>
      <Button
        size="icon"
        variant="ghost"
        aria-label="Full screen"
        title="Full screen"
        disabled={path === undefined}
        onClick={() => {
          if (path !== undefined) {
            startHandoff();
            navigate(path);
          }
        }}
      >
        <Maximize2Icon />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        aria-label="Close window"
        title="Close"
        onClick={desk.close}
      >
        <XIcon />
      </Button>
    </div>
  );
}
export function AppWindow(props: Props): ReactNode {
  const desk = useDesk();
  const {
    open: { source, inputs },
    from,
  } = props;
  const title = titleOf(desk, source);
  const { box, start, key, moving } = useFrame(props);
  const [path, report] = useState<string>();
  const grow = useGrow(from, box);
  // What is in the window reads it, all but a spreadsheet (window-content.tsx).
  const zoom: Record<`--${string}`, number> = { "--window-zoom": zoomOf(box.w) };
  const ref = usePanelFocus();
  return (
    <motion.section
      {...grow}
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-label={title}
      data-home-panel=""
      onKeyDown={key}
      className="pointer-events-auto absolute flex flex-col rounded-card border bg-background shadow-pop outline-none"
    >
      <WindowBar source={source} start={start} path={path} />
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-auto rounded-b-card [--chrome:0px]",
          moving && "pointer-events-none select-none",
        )}
        style={zoom}
      >
        <Suspense
          fallback={
            <p role="status" className="m-auto text-body text-fg-2">
              Opening…
            </p>
          }
        >
          <Content source={source} initial={inputs ?? {}} report={report} />
        </Suspense>
      </div>
      {EDGES.map(([edge, position]) => (
        <span
          key={edge}
          aria-hidden="true"
          data-edge={edge}
          className={cn("absolute z-10 touch-none", position)}
          onPointerDown={(event) => {
            start(event, edge);
          }}
        />
      ))}
    </motion.section>
  );
}
