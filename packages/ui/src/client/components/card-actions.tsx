// A card's viewing actions in one quiet "⋯" menu at the top right: Ask about this, Alert me, and
// Export (CSV / PNG). Hidden until the card is hovered or focused so a page of cards stays calm at
// rest, and left out of PNG exports.
import {
  BellIcon,
  DownloadIcon,
  EllipsisIcon,
  LoaderCircleIcon,
  MessageCircleIcon,
} from "lucide-react";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { usePageChat } from "../page-chat.ts";
import { AlertMeDialog, useAlertApi } from "./alert/alert-me.tsx";
import { type Download, useComponentDownloads, useExports } from "./exports.tsx";
import { MENU_ITEM } from "./more-menu.tsx";

/** What the menu adds for a card drawn by code written for its app. */
export interface CustomMenu {
  /** Downloads the rows the code offers. Undefined while it offers none. */
  readonly shown: Download | undefined;
}

interface CardActionsProps {
  readonly id: string;
  readonly title?: string | undefined;
  readonly dataset?: string | undefined;
  readonly custom?: CustomMenu | undefined;
}

function ExportItems({
  downloads,
  working,
  run,
  separated,
}: {
  readonly downloads: readonly Download[];
  readonly working: ReadonlySet<string>;
  readonly run: (item: Download) => () => void;
  readonly separated: boolean;
}): ReactNode {
  if (downloads.length === 0) {
    return null;
  }
  return (
    <>
      {separated ? <DropdownMenuSeparator /> : null}
      {downloads.map((item) => (
        <DropdownMenuItem
          key={item.label}
          className={MENU_ITEM}
          disabled={working.has(item.working)}
          onSelect={run(item)}
        >
          <DownloadIcon aria-hidden="true" className="size-4 text-fg-2" />
          Export {item.label}
        </DropdownMenuItem>
      ))}
    </>
  );
}

function PrimaryItems({
  onAsk,
  onAlert,
}: {
  readonly onAsk?: (() => void) | undefined;
  readonly onAlert?: (() => void) | undefined;
}): ReactNode {
  return (
    <>
      {onAsk !== undefined ? (
        <DropdownMenuItem className={MENU_ITEM} onSelect={onAsk}>
          <MessageCircleIcon aria-hidden="true" className="size-4 text-fg-2" />
          Ask about this
        </DropdownMenuItem>
      ) : null}
      {onAlert !== undefined ? (
        <DropdownMenuItem className={MENU_ITEM} onSelect={onAlert}>
          <BellIcon aria-hidden="true" className="size-4 text-fg-2" />
          Alert me
        </DropdownMenuItem>
      ) : null}
    </>
  );
}

function ExportFeedback({
  problem,
  working,
}: {
  readonly problem: string | undefined;
  readonly working: ReadonlySet<string>;
}): ReactNode {
  return (
    <>
      {problem === undefined ? null : (
        <span role="alert" className="text-[12.5px] text-destructive">
          {problem}
        </span>
      )}
      {working.size > 0 ? (
        <span role="status" className="text-[12.5px] text-fg-3">
          {[...working].join(" ")}
        </span>
      ) : null}
    </>
  );
}

function triggerLabel(title: string | undefined): string {
  return title !== undefined && title.trim() !== "" ? `Actions for ${title}` : "Card actions";
}

function ActionsTrigger({
  label,
  busy,
  triggerRef,
}: {
  readonly label: string;
  readonly busy: boolean;
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <DropdownMenuTrigger asChild>
      <Button
        ref={triggerRef}
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={label}
        title={label}
        className="text-fg-3 hover:text-foreground data-[state=open]:bg-hover data-[state=open]:text-foreground"
      >
        {busy ? (
          <LoaderCircleIcon aria-hidden="true" className="animate-spin" />
        ) : (
          <EllipsisIcon aria-hidden="true" />
        )}
      </Button>
    </DropdownMenuTrigger>
  );
}

function visibilityClass(keepVisible: boolean): string {
  return cn(
    "flex items-center gap-1.5 transition-opacity group-hover:opacity-100 focus-within:opacity-100",
    keepVisible ? "opacity-100" : "[@media(hover:hover)]:opacity-0",
  );
}

/** The rows a custom component offers, then the card's own exports. */
function useCardDownloads(
  id: string,
  dataset: string | undefined,
  custom: CustomMenu | undefined,
): readonly Download[] {
  const own = useComponentDownloads(id, dataset);
  return custom?.shown === undefined ? own : [custom.shown, ...own];
}

/** Defers a focus-taking action until Radix's dropdown finishes tearing down its focus trap. */
function useAfterMenuClose(): {
  readonly defer: (action: () => void) => () => void;
  readonly onCloseAutoFocus: (event: Event) => void;
} {
  const pendingRef = useRef<(() => void) | undefined>(undefined);
  const defer = (action: () => void) => () => {
    pendingRef.current = action;
  };
  const onCloseAutoFocus = (event: Event): void => {
    const next = pendingRef.current;
    if (next !== undefined) {
      pendingRef.current = undefined;
      event.preventDefault();
      next();
    }
  };
  return { defer, onCloseAutoFocus };
}

function ActionsMenu({
  label,
  problem,
  working,
  triggerRef,
  onCloseAutoFocus,
  children,
}: {
  readonly label: string;
  readonly problem: string | undefined;
  readonly working: ReadonlySet<string>;
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
  readonly onCloseAutoFocus: (event: Event) => void;
  readonly children: ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const busy = working.size > 0;
  return (
    <div data-export-hidden className={visibilityClass(open || busy || problem !== undefined)}>
      <ExportFeedback problem={problem} working={working} />
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <ActionsTrigger label={label} busy={busy} triggerRef={triggerRef} />
        <DropdownMenuContent
          align="end"
          sideOffset={4}
          className="w-48 rounded-(--theme-radius-control) p-1.5 shadow-pop"
          onCloseAutoFocus={onCloseAutoFocus}
        >
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** The quiet last line of a custom component's menu (concept/custom-components.md#how-it-is-marked). */
function CustomLine(): ReactNode {
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="px-2.5 py-1 text-xs font-normal text-fg-3">
        Custom component
      </DropdownMenuLabel>
    </>
  );
}

export function CardActions({ id, title, dataset, custom }: CardActionsProps): ReactNode {
  const askAbout = usePageChat()?.askAbout;
  const alertApi = useAlertApi(dataset);
  const downloads = useCardDownloads(id, dataset, custom);
  const { problem, working, run } = useExports();
  const [alertOpen, setAlertOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const { defer, onCloseAutoFocus } = useAfterMenuClose();

  const hasTop = [askAbout, alertApi].some((value) => value !== undefined);
  if (!hasTop && downloads.length === 0 && custom === undefined) {
    return null;
  }

  return (
    <>
      <ActionsMenu
        label={triggerLabel(title)}
        problem={problem}
        working={working}
        triggerRef={triggerRef}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <PrimaryItems
          onAsk={
            askAbout &&
            defer(() => {
              askAbout({ id, title: title ?? id });
            })
          }
          onAlert={
            alertApi &&
            defer(() => {
              setAlertOpen(true);
            })
          }
        />
        <ExportItems downloads={downloads} working={working} run={run} separated={hasTop} />
        {custom === undefined ? null : <CustomLine />}
      </ActionsMenu>
      {alertApi && dataset !== undefined ? (
        <AlertMeDialog
          open={alertOpen}
          onOpenChange={setAlertOpen}
          api={alertApi}
          dataset={dataset}
          title={title}
          returnFocusTo={triggerRef}
        />
      ) : null}
    </>
  );
}
