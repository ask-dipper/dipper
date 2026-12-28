import { BookOpenIcon, LayoutGridIcon, PlusIcon, SettingsIcon, UsersIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import { Segmented } from "../../components/segmented.tsx";
import { BAR, NeedsYou } from "./attention.tsx";
import { InProgressBar } from "./work.tsx";
import { useDesk } from "./desk.ts";
import { PANE } from "./frames.ts";
import { Freshness, HomeDates } from "./home-metrics.tsx";
import { HomeFilters } from "./filters.tsx";
import { ScenePicker } from "./scene.tsx";
import type { Surface } from "./surfaces.ts";

const SKIES = [
  { value: "now", label: "Now" },
  { value: "morning", label: "Morning" },
  { value: "noon", label: "Day" },
  { value: "dusk", label: "Dusk" },
] as const;

function Appearance({ close }: { readonly close: () => void }): ReactNode {
  const {
    edit,
    show,
    desktop: {
      layout: { scene, sky },
    },
    narrow,
  } = useDesk();
  return (
    <>
      <section className="flex flex-col gap-2">
        <h2 className="text-label font-semibold">Wallpaper</h2>
        <ScenePicker
          scene={scene}
          onPick={(next) => {
            edit({ op: "wallpaper", scene: next, sky });
          }}
        />
      </section>
      <section className="flex flex-col items-start gap-2">
        <h2 className="text-label font-semibold">Time of day</h2>
        <Segmented
          choices={SKIES}
          value={sky}
          onChange={(next) => {
            edit({ op: "wallpaper", scene, sky: next });
          }}
          label="Time of day"
          look="view"
        />
      </section>
      <div className="flex gap-2 border-t pt-3">
        {narrow ? null : (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              edit({ op: "tidy" });
              close();
            }}
          >
            <LayoutGridIcon />
            Tidy up
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            close();
            show({ kind: "reset" });
          }}
        >
          Start over
        </Button>
      </div>
    </>
  );
}

function Settings(): ReactNode {
  const [open, set] = useState(false);
  const {
    show,
    desktop: { canSave, canSetStarter },
  } = useDesk();
  const choose = (next: Surface): void => {
    set(false);
    show(next);
  };
  return (
    <Popover open={open} onOpenChange={set}>
      <PopoverTrigger aria-label="Home settings" title="Home settings" className={BAR}>
        <SettingsIcon aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent
        aria-label="Home settings"
        side="top"
        align="end"
        sideOffset={12}
        className="flex w-80 flex-col gap-4"
      >
        {canSave ? (
          <Appearance
            close={() => {
              set(false);
            }}
          />
        ) : (
          <p className="text-body text-fg-2">
            This workspace can’t save a layout. You can still open apps here.
          </p>
        )}
        {canSetStarter ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              choose({ kind: "publish" });
            }}
          >
            <UsersIcon />
            Set team starting layout
          </Button>
        ) : null}
        <a href="/docs/home.html" target="_blank" rel="noreferrer" className={BAR}>
          <BookOpenIcon aria-hidden="true" />
          Using Home
        </a>
      </PopoverContent>
    </Popover>
  );
}

export function Bar({ compact }: { readonly compact: boolean }): ReactNode {
  const { desktop, open, show, close, scale } = useDesk();
  const adding = open?.kind === "add";
  return (
    <footer
      className={cn(
        "flex shrink-0 justify-center border-t bg-card px-3",
        compact ? "py-1.5" : "h-14",
      )}
    >
      <div
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2",
          compact && "flex-wrap justify-between gap-y-0",
        )}
        style={{ maxWidth: PANE.maxWidth * scale }}
      >
        {desktop.canSave ? (
          <button
            data-home-trigger=""
            type="button"
            aria-pressed={adding}
            onClick={() => {
              if (adding) {
                close();
              } else {
                show({ kind: "add" });
              }
            }}
            className={BAR}
          >
            <PlusIcon aria-hidden="true" />
            Add
          </button>
        ) : (
          <span className="shrink-0 text-label text-fg-3">Your apps</span>
        )}
        <div
          className={cn(
            "flex min-w-0 items-center gap-2 overflow-x-auto px-1 py-1",
            compact ? "order-first basis-full" : "flex-1",
          )}
        >
          <HomeDates />
          {desktop.canSave ? <HomeFilters /> : null}
        </div>
        <Freshness />
        <InProgressBar />
        <NeedsYou />
        <Settings />
      </div>
    </footer>
  );
}
