// The box every component draws in: its title, "Ask about this", export menu, a notice when its dataset has rows
// left out, and its own loading, error, and restricted states, so one failed dataset leaves the
// rest of the page working (concept/interface.md#shared-states).
import { InspectButton } from "../inspection.tsx";
import { ROW_LIMIT } from "@dipper/core/browser";
import { MessageCircleIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { formatCount } from "../data/format.ts";
import { MetricTitle } from "./metric-card.tsx";
import { usePageChat } from "../page-chat.ts";
import { CardTitle } from "./edit/card-title.tsx";
import { CardMenu } from "./edit/menu.tsx";
import { useEdit } from "../data/app-edit.ts";
import { usePage } from "../page.ts";
import { AlertMe } from "./alert/alert-me.tsx";
import { ExportMenu } from "./exports.tsx";

const CUT_NOTICE = `Showing the first ${formatCount(ROW_LIMIT)} rows. Download the CSV for all of them.`;

interface FrameProps {
  readonly id: string;
  readonly title?: string | undefined;
  readonly dataset?: string | undefined;
  /** The Cube member of the one metric the component shows, whose card its title opens. */
  readonly metric?: string | undefined;
  /** What the card says about itself beside its actions, such as a sketch's "Ready". */
  readonly status?: ReactNode;
  /** A sketch's placeholder whose metric doesn't exist yet, which a dashed border marks. */
  readonly gap?: boolean | undefined;
  /**
   * A card with no title that keeps no room for one, such as a note: outside editing its body
   * starts at the top, and its actions sit over the top right corner.
   */
  readonly bare?: boolean | undefined;
  readonly children: ReactNode;
}

type DatasetLoad = NonNullable<ReturnType<ReturnType<typeof usePage>["datasets"]["get"]>>;

/** Whether the dataset's rows, or its comparison's, were cut at the row limit. */
function isCut(load: DatasetLoad): boolean {
  return (
    load.state === "loaded" &&
    (load.value.current.truncated || load.value.comparison?.truncated === true)
  );
}

const HEADING = "min-w-0 flex-1 py-0.5 text-sm font-medium wrap-anywhere text-fg-2";

/**
 * The card's title, as a heading. A card with no title, outside editing, keeps the space, so its
 * actions stay on the right, without a heading that says nothing.
 */
function Heading({ id, title, metric }: Pick<FrameProps, "id" | "title" | "metric">): ReactNode {
  const edit = useEdit();
  if (edit !== undefined) {
    return (
      <h2 className={HEADING}>
        <CardTitle id={id} shown={title} edit={edit} />
      </h2>
    );
  }
  if (title === undefined || title.trim() === "") {
    return <div className={HEADING} />;
  }
  return (
    <h2 className={HEADING}>
      <MetricTitle member={metric}>{title}</MetricTitle>
    </h2>
  );
}

/** How the card lays out: its rows, its title bar, and the actions in the bar. */
const LOOK = {
  /** Two rows, the title bar and the body, which takes the height the title leaves. */
  titled: {
    rows: "grid-rows-[auto_minmax(0,1fr)]",
    bar: "flex min-h-6 min-w-0 flex-wrap items-start justify-between gap-x-2",
    actions: "flex cursor-default items-center gap-1",
  },
  /**
   * One row, with the title bar lifted out of the flow into the corner. Over the body's text, the
   * actions take the card's color while they show.
   */
  bare: {
    rows: "grid-rows-[minmax(0,1fr)]",
    bar: "absolute top-3 right-3 z-10 flex min-w-0 items-start",
    actions:
      "flex cursor-default items-center gap-1 rounded-md group-hover:bg-card focus-within:bg-card",
  },
};

/**
 * The card's look. While editing, a bare card's title bar stays: it drags the card and holds the
 * box that adds a title.
 */
function useLook(bare: boolean | undefined): (typeof LOOK)["bare"] {
  const editing = useEdit() !== undefined;
  return bare === true && !editing ? LOOK.bare : LOOK.titled;
}

type BarProps = Pick<FrameProps, "id" | "title" | "dataset" | "metric" | "status"> & {
  readonly look: (typeof LOOK)["bare"];
};

/** The card's title bar: its title, unless the card is bare, and its actions. */
function Bar({ id, title, dataset, metric, status, look }: BarProps): ReactNode {
  const editing = useEdit() !== undefined;
  return (
    <header
      // An editor drags the component by its title bar (layout/edit/handle.ts), but not by the
      // actions in it. The cursor says so only in an editable tile, side by side.
      data-drag-handle
      className={`${look.bar} @3xl:group-data-[editable]/tile:cursor-grab @3xl:group-data-[editable]/tile:select-none @3xl:group-data-[editable]/tile:active:cursor-grabbing`}
    >
      {look === LOOK.bare ? null : <Heading id={id} title={title} metric={metric} />}
      <div data-no-drag className={look.actions}>
        {status}
        {editing ? null : (
          <>
            <ComponentContext id={id} title={title} />
            <AskAbout id={id} title={title} />
            <AlertMe dataset={dataset} title={title} />
            <ExportMenu id={id} dataset={dataset} />
          </>
        )}
      </div>
    </header>
  );
}

function ComponentContext({ id, title }: { id: string; title: string | undefined }) {
  const { app } = usePage();
  return (
    <InspectButton id={`component:${app.id}:${id}`} label={`Context for ${title ?? id}`} iconOnly />
  );
}

function menuTitle({ title, bare, id }: FrameProps): string {
  return title ?? (bare === true ? "note" : id);
}
export function Frame(props: FrameProps): ReactNode {
  const { id, title, dataset, metric, status, gap, children } = props;
  const { datasets, changed } = usePage();
  const look = useLook(props.bare);
  const load = dataset === undefined ? undefined : datasets.get(dataset);
  const card = (
    <section
      data-component={id}
      // A component the draft on the page changed draws a ring, and nothing inside the card, so
      // the card lays out as it will once published.
      data-changed={changed?.has(id) === true ? true : undefined}
      data-gap={gap === true ? true : undefined}
      aria-busy={load?.state === "loading" ? true : undefined}
      // The chat marks the component the agent points at (chat/point.tsx), which draws a ring.
      // Nothing is wider than the box: a long title wraps, and a wide table scrolls inside it.
      className={`group relative grid h-full min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] ${look.rows} gap-2 overflow-hidden rounded-card bg-card p-4 shadow-card text-card-foreground transition-shadow data-[changed]:ring-2 data-[changed]:ring-warning data-[pointed]:ring-2 data-[pointed]:ring-brand data-[gap]:outline-[1.5px] data-[gap]:-outline-offset-[1.5px] data-[gap]:outline-warning data-[gap]:outline-dashed`}
    >
      <Bar id={id} title={title} dataset={dataset} metric={metric} status={status} look={look} />
      <div className="flex min-h-0 min-w-0 flex-col gap-2">
        <div className="relative min-h-0 min-w-0 flex-1">{children}</div>
        {load !== undefined && isCut(load) ? <p>{CUT_NOTICE}</p> : null}
      </div>
    </section>
  );
  return (
    <CardMenu id={id} title={menuTitle(props)}>
      {card}
    </CardMenu>
  );
}

/**
 * "Ask about this" (concept/chat.md, "Context"): opens the chat with the component in the ask
 * box. Like the export menu it shows on hover, and not at all where there is no chat.
 */
function AskAbout({ id, title }: { id: string; title: string | undefined }): ReactNode {
  const askAbout = usePageChat()?.askAbout;
  if (askAbout === undefined) {
    return null;
  }
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label="Ask about this"
      title="Ask about this"
      className="[@media(hover:hover)]:opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
      onClick={() => {
        askAbout({ id, title: title ?? id });
      }}
    >
      <MessageCircleIcon />
    </Button>
  );
}
