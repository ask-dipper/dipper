// The export menus. A component's has a CSV of its dataset and a PNG of the component. It shows on
// hover, so screenshots leave it out, and not at all in a chat, where Dipper has no exports. While
// an export runs, the menu stays in view, says so, and won't start the same export again. The
// app's own menu (app-view/app-actions.tsx) is the same one, always in view.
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

/** A component's menu, which shows on hover or while an export runs. */
const hovered = (busy: boolean): string =>
  `flex items-center gap-2 transition-opacity group-hover:opacity-100 focus-within:opacity-100 ${busy ? "opacity-100" : "[@media(hover:hover)]:opacity-0"}`;

/** How the app's menu looks, and a component's. */
const LOOKS = {
  whole: { problem: "text-[12.5px] text-destructive", status: "text-[12.5px] text-fg-3" },
  part: { problem: "text-xs text-fg-2", status: "text-xs text-fg-2" },
};

interface DownloadMenuProps {
  readonly items: readonly Download[];
  /** The app's own menu: always in view, and it runs one export at a time. */
  readonly whole?: boolean;
}

/** A download button that opens the exports, with what the running ones say beside it. */
export function DownloadMenu({ items, whole = false }: DownloadMenuProps): ReactNode {
  const { problem, working, run } = useExports();
  const busy = working.size > 0;
  const look = whole ? LOOKS.whole : LOOKS.part;
  const icon = busy ? <LoaderCircleIcon className="animate-spin" /> : <DownloadIcon />;
  return (
    <div className={whole ? "flex items-center gap-2" : hovered(busy)}>
      {problem === undefined ? null : (
        <span role="alert" className={look.problem}>
          {problem}
        </span>
      )}
      {busy ? (
        <span role="status" className={look.status}>
          {[...working].join(" ")}
        </span>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {whole ? (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Export"
              title="Export"
              disabled={busy}
              className="text-fg-2 hover:text-foreground"
            >
              {icon}
            </Button>
          ) : (
            <Button variant="ghost" size="icon-xs" aria-label="Export">
              {icon}
            </Button>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={whole ? 6 : 4}>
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

export function ExportMenu({
  id,
  dataset,
}: {
  id: string;
  dataset?: string | undefined;
}): ReactNode {
  const items = useComponentDownloads(id, dataset);
  return items.length === 0 ? null : <DownloadMenu items={items} />;
}
