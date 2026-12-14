// A card's viewing actions in one quiet "⋯" menu at the top right: Ask about this, Context,
// Alert me, and Export (CSV / PNG). Hidden until the card is hovered or focused so a page of
// cards stays calm at rest, and left out of PNG exports.
import {
  BellIcon,
  BookOpen,
  DownloadIcon,
  EllipsisIcon,
  LoaderCircleIcon,
  MessageCircleIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { useInspector, type Inspector } from "../inspection.tsx";
import { usePageChat } from "../page-chat.ts";
import { usePage } from "../page.ts";
import { AlertMeDialog, useAlertApi } from "./alert/alert-me.tsx";
import { type Download, useComponentDownloads, useExports } from "./exports.tsx";
import { MENU_ITEM } from "./more-menu.tsx";

type AskAbout = NonNullable<ReturnType<typeof usePageChat>>["askAbout"];

interface CardActionsProps {
  readonly id: string;
  readonly title?: string | undefined;
  readonly dataset?: string | undefined;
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
  id,
  title,
  appId,
  askAbout,
  inspector,
  onAlert,
}: {
  readonly id: string;
  readonly title?: string | undefined;
  readonly appId: string;
  readonly askAbout?: AskAbout;
  readonly inspector?: Inspector | undefined;
  readonly onAlert?: (() => void) | undefined;
}): ReactNode {
  return (
    <>
      {askAbout !== undefined ? (
        <DropdownMenuItem
          className={MENU_ITEM}
          onSelect={() => {
            askAbout({ id, title: title ?? id });
          }}
        >
          <MessageCircleIcon aria-hidden="true" className="size-4 text-fg-2" />
          Ask about this
        </DropdownMenuItem>
      ) : null}
      {inspector !== undefined ? (
        <DropdownMenuItem
          className={MENU_ITEM}
          onSelect={() => {
            inspector.inspect(`component:${appId}:${id}`);
          }}
        >
          <BookOpen aria-hidden="true" className="size-4 text-fg-2" />
          Context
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

function ActionsTrigger({ label, busy }: { readonly label: string; readonly busy: boolean }) {
  return (
    <DropdownMenuTrigger asChild>
      <Button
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

export function CardActions({ id, title, dataset }: CardActionsProps): ReactNode {
  const { app } = usePage();
  const askAbout = usePageChat()?.askAbout;
  const inspector = useInspector();
  const alertApi = useAlertApi(dataset);
  const downloads = useComponentDownloads(id, dataset);
  const { problem, working, run } = useExports();
  const [menuOpen, setMenuOpen] = useState(false);
  const [alertOpen, setAlertOpen] = useState(false);

  const hasTop = [askAbout, inspector, alertApi].some((value) => value !== undefined);
  if (!hasTop && downloads.length === 0) {
    return null;
  }

  const busy = working.size > 0;
  const openAlert = alertApi
    ? () => {
        setAlertOpen(true);
      }
    : undefined;

  return (
    <>
      <div
        data-export-hidden
        className={visibilityClass(menuOpen || busy || problem !== undefined)}
      >
        <ExportFeedback problem={problem} working={working} />
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <ActionsTrigger label={triggerLabel(title)} busy={busy} />
          <DropdownMenuContent
            align="end"
            sideOffset={4}
            className="w-48 rounded-(--theme-radius-control) p-1.5 shadow-pop"
          >
            <PrimaryItems
              id={id}
              title={title}
              appId={app.id}
              askAbout={askAbout}
              inspector={inspector}
              onAlert={openAlert}
            />
            <ExportItems downloads={downloads} working={working} run={run} separated={hasTop} />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {alertApi && dataset !== undefined ? (
        <AlertMeDialog
          open={alertOpen}
          onOpenChange={setAlertOpen}
          api={alertApi}
          dataset={dataset}
          title={title}
        />
      ) : null}
    </>
  );
}
