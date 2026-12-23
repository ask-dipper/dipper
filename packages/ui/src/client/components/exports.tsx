// Exports. A component's are a CSV of its dataset and a PNG of the component, offered in its card
// actions (card-actions.tsx); the app's own download menu (app-view/app-actions.tsx) is here. While
// an export runs, the menu says so and won't start the same export again. A chat has no exports.
import { DownloadIcon, LoaderCircleIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { download, fromBase64 } from "../download.ts";
import { errorMessage } from "../data/load.ts";
import { usePage } from "../page.ts";

/** One export the menu offers. */
export interface Download {
  /** Its name in the menu. */
  readonly label: string;
  /** What the menu says while it runs. */
  readonly working: string;
  /** Makes the file and downloads it. */
  readonly run: () => Promise<void>;
}

/** What the exports running say, the last one's failure, and a way to run one. */
export function useExports(): {
  problem: string | undefined;
  working: ReadonlySet<string>;
  run: (item: Download) => () => void;
} {
  const [problem, setProblem] = useState<string>();
  const [working, setWorking] = useState<ReadonlySet<string>>(new Set());
  const run = (item: Download) => (): void => {
    setProblem(undefined);
    setWorking((now) => new Set(now).add(item.working));
    item
      .run()
      .catch((error: unknown) => {
        setProblem(errorMessage(error));
      })
      .finally(() => {
        setWorking((now) => new Set([...now].filter((each) => each !== item.working)));
      });
  };
  return { problem, working, run };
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

/** The app's download button that opens its exports, with what a running one says beside it. */
export function DownloadMenu({ items }: { readonly items: readonly Download[] }): ReactNode {
  const { problem, working, run } = useExports();
  const busy = working.size > 0;
  return (
    <div className="flex items-center gap-2">
      <ExportFeedback problem={problem} working={working} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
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
  const csv = (name: string): Download => ({
    label: "CSV",
    working: "Preparing the CSV. A large one takes a few minutes.",
    run: async () => {
      const file = await exportDataset(app.id, name, inputs);
      download(file.filename, "text/csv", file.csv);
    },
  });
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
