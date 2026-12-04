import { MessageCircleIcon } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { BarActions, type BarAction } from "../../charts/bar-actions.ts";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Popover, PopoverAnchor, PopoverContent } from "../../../vendor/shadcn/popover.tsx";
import type { BarSelection } from "@dipper/agent/browser";

interface Props {
  readonly choose: (selection: BarSelection) => void;
  readonly selectionFor: (index: number, key: string) => BarSelection | undefined;
  readonly children: ReactNode;
}

function isAnotherBar(target: EventTarget | null, bar: SVGRectElement): boolean {
  return (
    target instanceof SVGElement &&
    target.ownerSVGElement === bar.ownerSVGElement &&
    target.hasAttribute("data-bar-action")
  );
}

/** The plot reports the exact mark; the app supplies the action and its meaning. */
export function AskAboutBar({ choose, selectionFor, children }: Props): ReactNode {
  const [selected, setSelected] = useState<{ bar: SVGRectElement; selection: BarSelection }>();
  // Every bar reads this, so it stays the same function while `selectionFor` does.
  const actionFor = useCallback(
    (index: number, key: string): BarAction | undefined => {
      const selection = selectionFor(index, key);
      return selection === undefined
        ? undefined
        : {
            label: selection.label,
            select: (bar) => {
              setSelected({ bar, selection });
            },
          };
    },
    [selectionFor],
  );
  return (
    <Popover
      open={selected !== undefined}
      onOpenChange={(open) => {
        if (!open) {
          setSelected(undefined);
        }
      }}
    >
      <BarActions.Provider value={actionFor}>{children}</BarActions.Provider>
      {selected === undefined ? null : (
        <>
          <PopoverAnchor virtualRef={{ current: selected.bar }} />
          <PopoverContent
            side="top"
            className="w-auto p-1"
            aria-label={selected.selection.label}
            onEscapeKeyDown={() => {
              selected.bar.focus();
            }}
            onInteractOutside={(event) => {
              if (isAnotherBar(event.detail.originalEvent.target, selected.bar)) {
                event.preventDefault();
              }
            }}
          >
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                choose(selected.selection);
                setSelected(undefined);
              }}
            >
              <MessageCircleIcon /> Ask about this value
            </Button>
          </PopoverContent>
        </>
      )}
    </Popover>
  );
}
