// Exports. A component's are a CSV of its dataset and a PNG of the component, offered in its card
// actions (card-actions.tsx); the app's own download menu (app-view/app-actions.tsx) is here. While
// an export runs, the menu says so and won't start the same export again. A chat has no exports.
import { DownloadIcon, LoaderCircleIcon } from "lucide-react";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { download, fromBase64 } from "../download.ts";
import { pendingActions } from "../data/action.ts";
import { errorMessage } from "../data/load.ts";
import { ApiError } from "../response.ts";
import { usePage } from "../page.ts";
import { Problem } from "../states/problem.tsx";
import { ActionDialog } from "./action-dialog.tsx";

/** One export the menu offers. */
export interface Download {
  /** Its name in the menu. */
  readonly label: string;
  /** What the menu says while it runs. */
  readonly working: string;
  /** Makes the file and downloads it. */
  readonly run: () => Promise<void>;
  /** The same past the usual limits, for an export that can go past them once the person agrees. */
  readonly runLonger?: () => Promise<void>;
}

/** An export that a usual limit stopped, for the person to go on with or leave. */
export interface OverLimit {
  readonly reason: string;
  readonly goOn: () => void;
  readonly leave: () => void;
}

/** What the exports running say, the last one's failure, and a way to run one. */
export function useExports(): {
  problem: string | undefined;
  working: ReadonlySet<string>;
  overLimit: OverLimit | undefined;
  run: (item: Download) => () => void;
} {
  const [problem, setProblem] = useState<string>();
  const [stopped, setStopped] = useState<{ readonly item: Download; readonly reason: string }>();
  const [pending] = useState(pendingActions);
  const working = pending.use();
  const start = (item: Download, make: () => Promise<void>): void => {
    setProblem(undefined);
    void pending.run(item.working, make).catch((error: unknown) => {
      const reason = errorMessage(error);
      const canGoOn = item.runLonger !== undefined && make !== item.runLonger;
      if (canGoOn && error instanceof ApiError && error.code === "over_limit") {
        setStopped({ item, reason });
      } else {
        setProblem(reason);
      }
    });
  };
  const run = (item: Download) => (): void => {
    start(item, item.run);
  };
  const leave = (): void => {
    setStopped(undefined);
  };
  const overLimit = stopped && {
    reason: stopped.reason,
    goOn: () => {
      start(stopped.item, stopped.item.runLonger ?? stopped.item.run);
    },
    leave,
  };
  return { problem, working, overLimit, run };
}

/** Asks whether an export goes on past a usual limit, and says what that costs. */
export function OverLimitDialog({
  overLimit,
  returnFocusTo,
}: {
  readonly overLimit: OverLimit | undefined;
  readonly returnFocusTo: RefObject<HTMLElement | null>;
}): ReactNode {
  return overLimit === undefined ? null : (
    <ActionDialog
      title="Download it anyway?"
      description={overLimit.reason}
      submit={{ label: "Download anyway", busy: "Starting…" }}
      onSubmit={overLimit.goOn}
      onClose={overLimit.leave}
      returnFocusTo={returnFocusTo}
    >
      <p className="text-body text-fg-2">
        It could take up to an hour and slow Dipper for others. Keep this page open until it
        finishes. Excel opens at most 1,048,576 rows of a file.
      </p>
    </ActionDialog>
  );
}

/** Why the last export failed, and what the exports running say. */
export function ExportFeedback({
  problem,
  working,
}: {
  readonly problem: string | undefined;
  readonly working: ReadonlySet<string>;
}): ReactNode {
  return (
    <>
      <Problem text={problem} />
      {working.size > 0 ? (
        <span role="status" className="text-caption text-fg-3">
          {[...working].join(" ")}
        </span>
      ) : null}
    </>
  );
}

/** The app's download button that opens its exports, with what a running one says beside it. */
export function DownloadMenu({ items }: { readonly items: readonly Download[] }): ReactNode {
  const { problem, working, overLimit, run } = useExports();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const busy = working.size > 0;
  return (
    <div className="flex items-center gap-2">
      <OverLimitDialog overLimit={overLimit} returnFocusTo={triggerRef} />
      <ExportFeedback problem={problem} working={working} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={triggerRef}
            variant="ghost"
            size="icon-sm"
            aria-label="Export"
            title="Export"
            disabled={busy}
            className="text-fg-2 hover:text-foreground"
          >
            {busy ? <LoaderCircleIcon className="animate-spin" /> : <DownloadIcon />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={6}>
          {items.map((item) => (
            <DropdownMenuItem
              key={item.label}
              disabled={working.has(item.working)}
              onSelect={run(item)}
            >
              {item.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** The CSV and PNG downloads a component can run on the current page. */
export function useComponentDownloads(id: string, dataset?: string): readonly Download[] {
  const { app, inputs, api } = usePage();
  const { exportDataset, exportApp } = api;
  if (exportDataset === undefined || exportApp === undefined) {
    return [];
  }
  const csv = (name: string): Download => {
    const save = async (accepted: boolean): Promise<void> => {
      const file = await exportDataset(app.id, name, inputs, accepted);
      download(file.filename, "text/csv", file.csv);
    };
    return {
      label: "CSV",
      working: "Preparing the CSV. A large one takes a few minutes.",
      run: async () => save(false),
      runLonger: async () => save(true),
    };
  };
  const png: Download = {
    label: "PNG",
    working: "Preparing the PNG.",
    run: async () => {
      const file = await exportApp({ app: app.id, inputs, format: "png", component: id });
      download(file.filename, file.type, fromBase64(file.base64));
    },
  };
  return dataset === undefined ? [png] : [csv(dataset), png];
}
