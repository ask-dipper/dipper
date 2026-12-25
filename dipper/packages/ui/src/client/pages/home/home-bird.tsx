// A daily greeting is an invitation. It never focuses the bird or interrupts other work.
import type { HomeTile } from "@dipper/core/browser";
import { XIcon } from "lucide-react";
import { Popover as Primitive } from "radix-ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "../../../vendor/shadcn/popover.tsx";
import { Bird } from "../../brand/bird.tsx";
import { useLoad } from "../../data/load.ts";
import { Link } from "../../navigation/router.tsx";
import { useDesk, type Desk } from "./desk.ts";
import { useDrag } from "./drag.ts";
import { Queue } from "./attention.tsx";
import { greeting, dateLine } from "./home-words.ts";
import { freshness, whyNumber } from "./home-metrics.tsx";

function canSpeak(desk: Desk, item: HomeTile): boolean {
  const { items } = desk.desktop.layout;
  const room = items.reduce((total, tile) => total + tile.w * tile.h, 0) < 60;
  return (
    room &&
    !desk.narrow &&
    desk.desktop.canSave &&
    items.find((each) => each.kind === "bird")?.id === item.id
  );
}

function useGreeting(desk: Desk, item: HomeTile) {
  const { api, open, dragging } = desk;
  const [said, set] = useState<"asked" | "first" | "quiet">();
  const hidden = open !== undefined || dragging;
  const ready = canSpeak(desk, item) && !hidden && said === undefined;
  const request = useRef<Promise<{ first: boolean }> | undefined>(undefined);
  useEffect(() => {
    if (!ready) {
      return undefined;
    }
    let visible = true;
    const timer = setTimeout(() => {
      const active = document.activeElement;
      if (
        document.hidden ||
        active?.closest("input, textarea, [contenteditable=true], [role=dialog]") ||
        document.querySelector("[data-state=open][data-slot=popover-content]")
      ) {
        return;
      }
      request.current ??= api.markHomeGreeting();
      void request.current.then(
        ({ first }) => {
          if (visible) {
            set(first ? "first" : "quiet");
          }
        },
        () => {
          if (visible) {
            set("quiet");
          }
        },
      );
    }, 900);
    return () => {
      visible = false;
      clearTimeout(timer);
    };
  }, [api, ready]);
  const visible = said === "first" || said === "asked";
  if (hidden && visible) {
    set("quiet");
  }
  return {
    visible: visible && !hidden,
    asked: said === "asked",
    toggle: (on: boolean) => {
      set(on ? "asked" : "quiet");
    },
  };
}

function FirstItems({ close }: { readonly close: () => void }): ReactNode {
  const { desktop, show } = useDesk();
  const empty =
    desktop.source === "default" && !desktop.layout.items.some((item) => item.kind === "number");
  return (
    <>
      <p>
        Keep the apps and numbers you check most here. Drag shortcuts together to make a folder.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          onClick={() => {
            close();
            show({ kind: "add", first: "Apps" });
          }}
        >
          Add an app
        </Button>
        {empty ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              close();
              show({ kind: "start" });
            }}
          >
            Start me off
          </Button>
        ) : null}
      </div>
    </>
  );
}

function Welcome({ close }: { readonly close: () => void }): ReactNode {
  const { show, desktop } = useDesk();
  if (!desktop.canSave) {
    return <p>Open an app here. This workspace can’t save a layout.</p>;
  }
  if (desktop.source === "team") {
    return (
      <>
        <p>Your team picked this layout to get you started. You can make it your own.</p>
        <Button
          size="sm"
          onClick={() => {
            close();
            show({ kind: "help" });
          }}
        >
          Show me how
        </Button>
      </>
    );
  }
  if (!desktop.layout.items.some((each) => each.kind === "app" || each.kind === "hub")) {
    return <FirstItems close={close} />;
  }
  return (
    <p>
      Open a shortcut, or choose <strong>Add</strong> to bring another chart onto Home.
    </p>
  );
}

function useReport({ api, home, reads, revision }: Desk) {
  const ready =
    home.state === "loaded" &&
    home.value.metrics.length > 0 &&
    home.value.metrics.every(({ name }) => reads.has(name) && reads.get(name)?.state !== "loading");
  return useLoad(ready ? api.getHomeGreeting : undefined, { again: revision });
}
const VERBS = { up: "rose", down: "fell", none: "changed" };

function Change({ close }: { readonly close: () => void }): ReactNode {
  const desk = useDesk();
  const { home, chat } = desk;
  const report = useReport(desk);
  if ([home.state, report.state].includes("failed")) {
    return <p>I couldn’t check your numbers. Try again in a moment.</p>;
  }
  if (home.state === "loaded" && !home.value.metrics.length) {
    return <Welcome close={close} />;
  }
  if (report.state !== "loaded" || home.state !== "loaded") {
    return <p>Checking your numbers…</p>;
  }
  const { biggest, unavailable } = report.value;
  if (!biggest) {
    return unavailable ? (
      <p>Some numbers aren’t available yet.</p>
    ) : (
      <p>No change stands out in your numbers.</p>
    );
  }
  const { title, change } = biggest;
  const question = whyNumber(home.value, title);
  return (
    <p>
      <strong>
        {title} {VERBS[change.direction]} {change.text}
      </strong>{" "}
      from the previous period.{unavailable > 0 ? " Some numbers couldn’t be checked." : ""}{" "}
      {chat ? (
        <button
          type="button"
          className="rounded-chip font-semibold whitespace-nowrap text-brand-strong hover:underline"
          onClick={() => {
            close();
            chat.ask({ text: question });
          }}
        >
          Ask why
        </button>
      ) : (
        <Link className="text-brand-strong hover:underline" href="/apps">
          Browse apps
        </Link>
      )}
    </p>
  );
}

function Bubble({ close }: { readonly close: () => void }): ReactNode {
  const desk = useDesk();
  const { name, calendar, now, desktop, home } = desk;
  const info = freshness(desk);
  const zone = calendar.state === "loaded" ? calendar.value.timezone : undefined;
  return (
    <>
      <div className="flex w-full items-center justify-between gap-2">
        <p className="text-body font-semibold" title={dateLine(now, zone)}>
          {greeting(now, zone, name)}
        </p>
        <button
          type="button"
          aria-label="Dismiss greeting"
          onClick={close}
          className="rounded-chip p-1 text-fg-3 hover:bg-hover"
        >
          <XIcon aria-hidden="true" className="size-3.5" />
        </button>
      </div>
      {desktop.source === "team" && home.state === "loaded" && home.value.metrics.length > 0 ? (
        <p>Your team picked this layout. You can make it your own.</p>
      ) : null}
      {info?.late === true ? (
        <p className="text-warning">{info.label}. Some numbers may be out of date.</p>
      ) : null}
      <Change close={close} />
      <Queue close={close} compact />
      <Primitive.Arrow asChild width={26} height={20}>
        <svg viewBox="0 0 26 20" className="-mt-px overflow-visible">
          <path d="M2 -1 C4 8 5 14 13 20 C12 13 16 6 24 -1 Z" className="fill-popover" />
          <path d="M2 0 C4 8 5 14 13 20 C12 13 16 6 24 0" className="fill-none stroke-border" />
        </svg>
      </Primitive.Arrow>
    </>
  );
}

export function HomeBird({ item }: { readonly item: HomeTile }): ReactNode {
  const desk = useDesk();
  const { visible, asked, toggle } = useGreeting(desk, item);
  const returnFocus = useRef(false);
  const { begin } = useDrag();
  const busy = desk.chat?.conversations?.some((each) => each.waiting === true) === true;
  return (
    <Popover open={visible} onOpenChange={toggle}>
      <PopoverTrigger
        aria-label="Ask the bird what changed"
        onPointerDown={(event) => {
          begin(event, item, "move");
        }}
        className="relative flex size-full items-end justify-center rounded-card pb-1 outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
      >
        <span className="absolute bottom-0 h-6 w-3/4 rounded-[50%] bg-water/35" />
        <span className="relative">
          <Bird size={item.h === 1 ? 92 : 112} followsPointer={!busy} working={busy} />
          <PopoverAnchor asChild>
            <span aria-hidden="true" className="absolute top-[42%] left-[90%] size-px" />
          </PopoverAnchor>
        </span>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align={item.x >= 1 ? "end" : "start"}
        alignOffset={-26}
        sideOffset={7}
        aria-label="From Dipper"
        className="flex max-h-[min(25rem,75vh)] w-66 flex-col items-start gap-2 overflow-y-auto px-4 py-3 text-label"
        onOpenAutoFocus={(event) => {
          returnFocus.current = asked;
          if (!asked) {
            event.preventDefault();
          }
        }}
        onCloseAutoFocus={(event) => {
          if (!returnFocus.current) {
            event.preventDefault();
          }
        }}
        onPointerDown={(event) => {
          event.stopPropagation();
        }}
      >
        <Bubble
          close={() => {
            toggle(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
