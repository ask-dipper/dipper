// A cube's drafts on the Data page (concept/interface.md#drafts-in-the-app): how many beside its
// title, and each one above its rows, which opens it beside them.
import { counted } from "../../data/format.ts";
import type { ListedCube, ListedDraft } from "@dipper/core/browser";
import { ChevronRightIcon } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api } from "../../api.ts";
import { DraftMark } from "../../components/draft-mark.tsx";
import { useLoad } from "../../data/load.ts";
import { CubeDraftPanel, type CubeDraftApi } from "./cube-draft-panel.tsx";
import type { CubeDraftKind } from "../../drafts/cube-kinds.ts";
import { cubeDraftRows, type CubeDraftRow } from "./cube-drafts.ts";

const NONE: readonly ListedDraft[] = [];

/**
 * The drafts of the kinds the person may publish, read once for every cube. A list that fails
 * gives none: the page is for browsing first, and drafts are extra.
 */
export function useCubeDrafts(
  api: Pick<Api, "listKeptDrafts">,
  kinds: readonly CubeDraftKind[],
): readonly ListedDraft[] {
  const asked = kinds.join(" ");
  const drafts = useLoad(
    useCallback(
      async () =>
        asked === ""
          ? Promise.resolve(NONE)
          : (
              await Promise.all(asked.split(" ").map(async (kind) => api.listKeptDrafts(kind)))
            ).flat(),
      [api, asked],
    ),
  );
  return drafts.state === "loaded" ? drafts.value : NONE;
}

/** How many drafts the cube has, beside its title. */
export function DraftCount({ rows }: { rows: readonly CubeDraftRow[] }): ReactNode {
  if (rows.length === 0) {
    return null;
  }
  return (
    <DraftMark title="Drafts nobody has published yet">{counted(rows.length, "draft")}</DraftMark>
  );
}

/** A cube's drafts, each a line that opens it. */
export function DraftList(props: {
  readonly rows: readonly CubeDraftRow[];
  readonly open: string | undefined;
  readonly onOpen: (key: string) => void;
}): ReactNode {
  const { rows, open, onOpen } = props;
  if (rows.length === 0) {
    return null;
  }
  return (
    <ul
      aria-label="Drafts"
      className="flex flex-col overflow-hidden rounded-panel border lg:max-h-[min(25dvh,16rem)] lg:overflow-y-auto"
    >
      {rows.map((row) => {
        const key = draftKey(row);
        return (
          <li key={key} className="shrink-0 border-b border-line-faint last:border-b-0">
            <button
              type="button"
              aria-pressed={open === key}
              onClick={() => {
                onOpen(key);
              }}
              className={cn(
                "flex w-full items-center gap-3 px-3.5 py-2 text-left text-[13.5px] outline-none hover:bg-hover focus-visible:bg-hover",
                open === key && "bg-selected",
              )}
            >
              <span className="w-32 shrink-0 text-fg-3">{row.what}</span>
              <span className="font-medium text-foreground">{row.title}</span>
              <ChevronRightIcon aria-hidden="true" className="ml-auto size-3.5 text-fg-3" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** What a draft is known by on the page: its kind and name, since a cube and its access share one. */
const draftKey = ({ kind, draft }: CubeDraftRow): string => `${kind} ${draft.name}`;

/** The cube's drafts on its card: the list, the one open, and its panel beside the rows. */
export interface CubeDrafting {
  readonly rows: readonly CubeDraftRow[];
  readonly open: string | undefined;
  readonly onOpen: (key: string) => void;
  readonly panel: ReactNode;
}

interface DraftingProps {
  readonly cube: ListedCube;
  readonly drafts: readonly ListedDraft[];
  readonly api: CubeDraftApi;
  readonly notify: (text: string) => void;
}

export function useDrafting({ cube, drafts, api, notify }: DraftingProps): CubeDrafting {
  const [open, setOpen] = useState<string>();
  const rows = cubeDraftRows(cube, drafts);
  const opened = rows.find((row) => draftKey(row) === open);
  return {
    rows,
    open: opened === undefined ? undefined : draftKey(opened),
    onOpen: setOpen,
    panel:
      opened === undefined ? null : (
        <CubeDraftPanel
          // A draft changed in the chat lists a new version, which opens and previews again.
          key={`${draftKey(opened)}@${String(opened.draft.version)}`}
          row={opened}
          api={api}
          notify={notify}
          onClose={() => {
            setOpen(undefined);
          }}
        />
      ),
  };
}
