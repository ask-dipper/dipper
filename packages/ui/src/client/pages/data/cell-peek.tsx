// A cell of the Data page's row tables, whose text is cut off with an ellipsis when it doesn't fit
// (concept/interface.md#data-page). Resting the pointer on a cut cell, or tapping it on a touch
// screen, opens its whole value in a card under it: wrapped, JSON indented, with a button to copy
// it. Only an open cell mounts the card, so a wide table stays plain text.
import { CopyIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Popover, PopoverAnchor, PopoverContent } from "../../../vendor/shadcn/popover.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { copy } from "../../components/copy.ts";
import { formatCount } from "../../data/format.ts";

/** How long the pointer rests on a cell before its card opens, and lingers off it before it closes. */
const OPEN_AFTER = 300;
const CLOSE_AFTER = 100;

const overflows = (element: HTMLElement | null): boolean =>
  element !== null && element.scrollWidth > element.clientWidth;

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * A value as the card shows it: a JSON list or object indented, when reading it again loses
 * nothing, such as a number's trailing zero; any other text as it is.
 */
export function fullValueOf(text: string): { text: string; json: boolean } {
  const parsed = /^[[{]/u.test(text) ? jsonOf(text) : undefined;
  if (parsed === undefined || JSON.stringify(parsed) !== text) {
    return { text, json: false };
  }
  return { text: JSON.stringify(parsed, null, 2), json: true };
}

/**
 * Whether the cell's card is open, and the handlers that open and close it: after a rest on the
 * cell, while the pointer is on the cell or the card, and only for a cell whose text is cut.
 */
function useCellOpen(span: RefObject<HTMLSpanElement | null>) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );
  const after = (wait: number, then: () => void) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(then, wait);
  };
  const stay = () => {
    clearTimeout(timer.current);
  };
  return {
    open,
    stay,
    show: (next: boolean) => {
      stay();
      setOpen(next && overflows(span.current));
    },
    enter: () => {
      after(OPEN_AFTER, () => {
        setOpen(overflows(span.current));
      });
    },
    leave: () => {
      after(CLOSE_AFTER, () => {
        setOpen(false);
      });
    },
  };
}

const CUT_NOTE = "mt-2 text-[12px] text-fg-3";

/** What the card says: the value, a note if it was cut before it reached the page, and Copy. */
function FullValue({ text, cutAt }: { text: string; cutAt?: number | undefined }): ReactNode {
  const [status, setStatus] = useState("");
  const shown = fullValueOf(text);
  const cut = cutAt !== undefined && text.length === cutAt + 1 && text.endsWith("…");
  return (
    <>
      <div data-full-value className="max-h-80 max-w-[32rem] overflow-auto">
        <pre
          className={cn(
            "text-[12.5px] leading-relaxed wrap-anywhere whitespace-pre-wrap text-foreground",
            shown.json ? "font-mono" : "font-sans",
          )}
        >
          {shown.text}
        </pre>
      </div>
      {cut && <p className={CUT_NOTE}>Cut at {formatCount(cutAt)} characters.</p>}
      <div className="mt-3 flex items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() => {
            setStatus("");
            void copy(text).then(
              () => {
                setStatus("Copied.");
              },
              () => {
                setStatus("Couldn’t copy. Select the text and copy it manually.");
              },
            );
          }}
        >
          <CopyIcon aria-hidden="true" />
          Copy
        </Button>
        <p role="status" className="text-[12px] text-fg-2">
          {status}
        </p>
      </div>
    </>
  );
}

interface CellPeekProps {
  /** The cell's text, as the table shows it. */
  readonly text: string;
  /** Whether the screen is touched, so a tap opens the card in place of a hover. */
  readonly touch: boolean;
  /** The most characters the page asked for, past which the value was cut before it came. */
  readonly cutAt?: number | undefined;
}

/** A cell's text, cut to the cell, with its full value on hover or a tap. */
export function CellPeek({ text, touch, cutAt }: CellPeekProps): ReactNode {
  const span = useRef<HTMLSpanElement>(null);
  const { open, show, enter, leave, stay } = useCellOpen(span);
  const pointer = touch ? {} : { onPointerEnter: enter, onPointerLeave: leave };
  return (
    <>
      <span
        ref={span}
        className="block max-w-72 truncate"
        {...pointer}
        onClick={
          touch
            ? () => {
                show(!open);
              }
            : undefined
        }
      >
        {text}
      </span>
      {open && (
        <Popover open onOpenChange={show}>
          <PopoverAnchor virtualRef={span} />
          <PopoverContent
            side="bottom"
            align="start"
            collisionPadding={8}
            aria-label="Full value"
            className="w-auto max-w-[min(34rem,90vw)] p-3 font-normal whitespace-normal"
            {...(touch ? {} : { onPointerEnter: stay, onPointerLeave: leave })}
            onOpenAutoFocus={(event) => {
              if (!touch) {
                event.preventDefault();
              }
            }}
            onInteractOutside={(event) => {
              // A tap on the cell itself toggles the card, so it isn't a tap outside it.
              if (event.target instanceof Node && span.current?.contains(event.target) === true) {
                event.preventDefault();
              }
            }}
          >
            <FullValue text={text} cutAt={cutAt} />
          </PopoverContent>
        </Popover>
      )}
    </>
  );
}
