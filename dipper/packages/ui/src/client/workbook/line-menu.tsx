import type { WorkbookOp } from "@dipper/core/browser";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { ActionDialog } from "../components/action-dialog.tsx";
import { MENU, MENU_ITEM } from "../components/more-menu.tsx";
import { limit, lineLabel, type LineTarget } from "./structure.ts";

interface Props {
  readonly target: LineTarget;
  /** Closes the menu and makes the edit; the page shows a failure. */
  readonly run: (op: WorkbookOp) => void;
  readonly close: () => void;
}
function describe({ axis, start, count }: LineTarget) {
  const row = axis === "row";
  const first = lineLabel(axis, start);
  const range = count === 1 ? first : `${first}–${lineLabel(axis, start + count - 1)}`;
  const what = count === 1 ? axis : `${String(count)} ${axis}s`;
  const selection = count === 1 ? axis : `${axis}s`;
  const before = row ? "above" : "left";
  const after = row ? "below" : "right";
  return { what, range, selection, before, after, row };
}

function DeleteLines({ target, run, close }: Props) {
  const { selection, range } = describe(target);
  const { axis, start, count, sheetId, name } = target;
  return (
    <ActionDialog
      title={`Delete ${selection} ${range}?`}
      description={`This removes the cells in ${selection} ${range} on ${name}. The remaining ${axis}s move ${axis === "row" ? "up" : "left"} to fill the gap.`}
      destructive
      submit={{ label: `Delete ${selection}`, busy: "Deleting…" }}
      onClose={close}
      onSubmit={async () => {
        run({ op: "deleteLines", axis, start, count, sheetId });
        return Promise.resolve();
      }}
    />
  );
}

interface Items {
  readonly target: LineTarget;
  readonly choose: (op: WorkbookOp) => () => void;
}
function Inserts({ target, choose }: Items) {
  const { axis, start, count, sheetId } = target;
  const { before, after, what } = describe(target);
  const op = { axis, start, count, sheetId };
  const last = limit(axis) - count + 1;
  return (
    <>
      <DropdownMenuItem
        className={MENU_ITEM}
        disabled={start > last}
        onSelect={choose({ op: "insertLines", ...op })}
      >
        <PlusIcon />
        Insert {what} {before}
      </DropdownMenuItem>
      <DropdownMenuItem
        className={MENU_ITEM}
        disabled={start + count > last}
        onSelect={choose({ op: "insertLines", ...op, start: start + count })}
      >
        <PlusIcon />
        Insert {what} {after}
      </DropdownMenuItem>
    </>
  );
}
function Moves({ target, choose }: Items) {
  const { axis, start, count, sheetId } = target;
  const row = axis === "row";
  const op = { axis, start, count, sheetId };
  return (
    <>
      <DropdownMenuItem
        className={MENU_ITEM}
        disabled={start === 1}
        onSelect={choose({ op: "moveLines", ...op, to: start - 1 })}
      >
        {row ? <ArrowUpIcon /> : <ArrowLeftIcon />}Move {row ? "up" : "left"}
      </DropdownMenuItem>
      <DropdownMenuItem
        className={MENU_ITEM}
        disabled={start + count > limit(axis)}
        onSelect={choose({ op: "moveLines", ...op, to: start + 1 })}
      >
        {row ? <ArrowDownIcon /> : <ArrowRightIcon />}Move {row ? "down" : "right"}
      </DropdownMenuItem>
    </>
  );
}

function Anchor({ target }: { readonly target: LineTarget }) {
  return (
    <DropdownMenuTrigger asChild>
      <span
        aria-hidden="true"
        tabIndex={-1}
        className="pointer-events-none fixed size-px"
        style={{ left: target.x, top: target.y }}
      />
    </DropdownMenuTrigger>
  );
}
export function LineMenu(props: Props): ReactNode {
  const { target, run, close } = props;
  const [deleting, confirm] = useState(false);
  if (deleting) {
    return <DeleteLines {...props} />;
  }
  const { what, selection, range } = describe(target);
  const choose = (op: WorkbookOp) => () => {
    run(op);
  };
  const title = `${selection.charAt(0).toUpperCase() + selection.slice(1)} ${range}`;
  return (
    <DropdownMenu
      open
      modal={false}
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
    >
      <Anchor target={target} />
      <DropdownMenuContent
        align="start"
        sideOffset={3}
        className={cn(MENU, "w-56")}
        aria-label={title}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
        }}
      >
        <DropdownMenuLabel className="px-2.5 text-caption font-normal text-fg-2">
          {title}
        </DropdownMenuLabel>
        <Inserts target={target} choose={choose} />
        <DropdownMenuSeparator />
        <Moves target={target} choose={choose} />
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          className={MENU_ITEM}
          onSelect={(event) => {
            event.preventDefault();
            confirm(true);
          }}
        >
          <Trash2Icon />
          Delete {what}…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
