// A sketch's label in the app's heading row (concept/apps.md#sketches), beside the Draft mark: the
// Sketch badge and "No numbers on this page are real" while nothing is real, then a chip counting
// the placeholders left. It opens what the line under the heading used to hold: how many are ready
// and how many need a metric, "Promote all" for an editor while any is ready, and, while editing,
// a way to add a callout to the page. An app that isn't a sketch shows none of it.
import type { App } from "@dipper/core/browser";
import { StickyNoteIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import { CalloutDialog } from "../components/callout-dialog.tsx";
import { useSketchAsks } from "../components/sketch-asks.ts";
import type { SendOp } from "../data/app-edit.ts";
import { counted } from "../data/format.ts";
import type { Gaps } from "../data/use-gaps.ts";
import { usePage } from "../page.ts";
import { BADGE, Counts, placeholdersLeft, sketchCounts, sketchLabel } from "./sketch-bar.tsx";

const CHIP =
  "inline-flex shrink-0 items-center gap-1.5 rounded-full border border-dashed border-border-strong px-2.5 py-0.5 text-xs text-fg-3 hover:text-fg-2 focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none";

/** The chip's words: the badge and its sentence, the count of placeholders left, or "Sketch". */
function ChipWords({ badge, left }: { badge: boolean | undefined; left: number }): ReactNode {
  if (badge === true) {
    return (
      <>
        <span className={BADGE}>Sketch</span>
        No numbers on this page are real.
      </>
    );
  }
  if (badge === false) {
    return counted(left, "placeholder");
  }
  return "Sketch";
}

interface SketchStatusProps {
  /** Changes the draft, while editing. Adding a callout to the page needs it. */
  readonly edit?: SendOp | undefined;
}

/** The sketch's chip in the heading's row, for the app on the page. */
export function SketchStatus({ edit }: SketchStatusProps): ReactNode {
  const { app, gaps } = usePage();
  const promoteAll = useSketchAsks()?.promoteAll;
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const label = sketchLabel(app);
  if (!shown(app, label, edit)) {
    return null;
  }
  const ready = promoteAll !== undefined && sketchCounts(app, gaps).ready > 0;
  const close = () => {
    setOpen(false);
  };
  const add = () => {
    setAdding(true);
  };
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger className={CHIP} title={label?.says}>
          <ChipWords badge={label?.badge} left={placeholdersLeft(app)} />
        </PopoverTrigger>
        <PopoverContent align="start" className="flex w-80 flex-col gap-3 p-3 text-[13px]">
          {label === undefined ? null : <p className="text-fg-2">{label.says}</p>}
          <Counted app={app} gaps={gaps} />
          <Actions
            promoteAll={ready ? promoteAll : undefined}
            add={edit === undefined ? undefined : add}
            close={close}
          />
        </PopoverContent>
      </Popover>
      <AddDialog
        edit={adding ? edit : undefined}
        close={() => {
          setAdding(false);
        }}
      />
    </>
  );
}

/** On a sketch with placeholders left, or, with none left, while editing to add a callout. */
function shown(app: App, label: unknown, edit: SendOp | undefined): boolean {
  return app.sketch === true && (label !== undefined || edit !== undefined);
}

function Counted({ app, gaps }: { app: App; gaps: Gaps | undefined }): ReactNode {
  return gaps === undefined ? null : (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-fg-3">
      <Counts app={app} gaps={gaps} />
    </p>
  );
}

interface AddDialogProps {
  /** Changes the draft, while the person is adding a callout. */
  readonly edit: SendOp | undefined;
  readonly close: () => void;
}

/** The dialog that adds a callout to the page itself. */
function AddDialog({ edit, close }: AddDialogProps): ReactNode {
  return edit === undefined ? null : (
    <CalloutDialog change={{ kind: "add" }} edit={edit} close={close} />
  );
}

interface ActionsProps {
  readonly promoteAll: (() => void) | undefined;
  readonly add: (() => void) | undefined;
  readonly close: () => void;
}

/** Promote all and "Add callout", each closing the menu, when the person may use them. */
function Actions({ promoteAll, add, close }: ActionsProps): ReactNode {
  if (promoteAll === undefined && add === undefined) {
    return null;
  }
  const then = (act: () => void) => () => {
    close();
    act();
  };
  return (
    <div className="flex flex-wrap gap-2">
      {promoteAll === undefined ? null : (
        <Button
          type="button"
          variant="outline"
          size="xs"
          data-dipper-launch=""
          onClick={then(promoteAll)}
        >
          Promote all
        </Button>
      )}
      {add === undefined ? null : (
        <Button type="button" variant="outline" size="xs" onClick={then(add)}>
          <StickyNoteIcon />
          Add page callout
        </Button>
      )}
    </div>
  );
}
