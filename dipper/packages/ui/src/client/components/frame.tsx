// The box every component draws in: its title, hover actions menu, a notice when its dataset has
// rows left out, and its own loading, error, and restricted states, so one failed dataset leaves
// the rest of the page working (concept/interface.md#shared-states).
import { placedComponents, ROW_LIMIT, type Component } from "@dipper/core/browser";
import { SparklesIcon } from "lucide-react";
import type { ReactNode } from "react";
import { formatCount } from "../data/format.ts";
import { cardDatasets } from "../data/use-datasets.ts";
import { AnalysisLabel, AnalysisTag } from "./analysis-label.tsx";
import { useLevels } from "./dataset.ts";
import { MetricTitle } from "./metric-card.tsx";
import { CardTitle } from "./edit/card-title.tsx";
import { CardMenu } from "./edit/menu.tsx";
import { useEdit } from "../data/app-edit.ts";
import { usePage } from "../page.ts";
import { CardMapping } from "../inputs/card-mapping.tsx";
import { CardFilters, useFilterHighlight } from "../inputs/coverage.tsx";
import { CardActions, type CustomMenu } from "./card-actions.tsx";

const cutNotice = (name: string): string =>
  `Showing the first ${formatCount(ROW_LIMIT)} rows of ${name}.`;
const CUT_NOTICE = `Showing the first ${formatCount(ROW_LIMIT)} rows. Download the CSV for all of them.`;

interface FrameProps {
  readonly id: string;
  readonly title?: string | undefined;
  readonly dataset?: string | undefined;
  /** Other datasets it reads. Their rows aren't in its CSV. */
  readonly also?: readonly string[] | undefined;
  /** The Cube member of the one metric the component shows, whose card its title opens. */
  readonly metric?: string | undefined;
  /** What the card says about itself beside its actions, such as a sketch's "Ready". */
  readonly status?: ReactNode;
  /** A sketch's placeholder whose metric doesn't exist yet, which a dashed border marks. */
  readonly gap?: boolean | undefined;
  /** Untitled notes keep no title row, even while editing. Add a title in the Edit menu. */
  readonly bare?: boolean | undefined;
  /** A summary has a tinted card, a stronger title and a visible refresh action, even at rest. */
  readonly briefing?: boolean;
  /** A card drawn by code written for its app. */
  readonly custom?: CustomMenu | undefined;
  readonly children: ReactNode;
}

type DatasetLoad = NonNullable<ReturnType<ReturnType<typeof usePage>["datasets"]["get"]>>;

/** Whether the dataset's rows, or its comparison's, were cut at the row limit. */
function isCut(load: DatasetLoad | undefined): boolean {
  return (
    load?.state === "loaded" &&
    (load.value.current.truncated || load.value.comparison?.truncated === true)
  );
}

const HEADING = "min-w-0 flex-1 py-0.5 text-body font-medium wrap-anywhere text-fg-2";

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

const PLAIN = "bg-card";

/** How the card looks: its surface, its rows, its title bar, and the actions in the bar. */
const LOOK = {
  /** Two rows, the title bar and the body, which takes the height the title leaves. */
  titled: {
    surface: PLAIN,
    rows: "grid-rows-[auto_minmax(0,1fr)]",
    bar: "flex min-h-6 min-w-0 flex-wrap items-start justify-between gap-x-2",
    actions: "flex cursor-default items-center gap-1",
  },
  /** The accent's tint sets text an AI model wrote apart from a Markdown card. */
  briefing: {
    surface: "bg-brand-tint",
    rows: "@container/briefing grid-rows-[auto_minmax(0,1fr)]",
    bar: "flex min-w-0 items-center gap-2 [&>h2]:truncate [&>h2]:text-lead [&>h2]:font-semibold [&>h2]:text-foreground",
    actions: "flex cursor-default items-center gap-2",
  },
  /**
   * One row, with the title bar lifted out of the flow into the corner. Over the body's text, the
   * actions take the card's color while they show.
   */
  bare: {
    surface: PLAIN,
    rows: "grid-rows-[minmax(0,1fr)]",
    bar: "absolute top-3 right-3 z-10 flex min-w-0 items-start",
    actions:
      "flex cursor-default items-center gap-1 rounded-md group-hover:bg-card focus-within:bg-card",
  },
};

type BarProps = Pick<FrameProps, "id" | "title" | "dataset" | "metric" | "status" | "custom"> & {
  readonly look: (typeof LOOK)["bare"];
};

/** The card's title bar: its title, unless the card is bare, and its actions. */
function Bar({ id, title, dataset, metric, status, custom, look }: BarProps): ReactNode {
  const editing = useEdit() !== undefined;
  const analysis = useAnalysis(id);
  return (
    <header
      // Editors drag titled cards by the bar, not its actions. Untitled notes move by the grip.
      data-drag-handle
      className={`${look.bar} @3xl:group-data-[editable]/tile:cursor-grab @3xl:group-data-[editable]/tile:select-none @3xl:group-data-[editable]/tile:active:cursor-grabbing`}
    >
      {look === LOOK.briefing ? (
        <SparklesIcon aria-hidden="true" className="size-4 shrink-0 text-brand" />
      ) : null}
      {look === LOOK.bare ? null : <Heading id={id} title={title} metric={metric} />}
      <div data-no-drag className={look.actions}>
        {analysis === undefined || look === LOOK.bare ? null : <AnalysisTag warnings={analysis} />}
        {status}
        <CardFilters id={id} title={title ?? id} />
        {editing ? null : <CardActions id={id} title={title} dataset={dataset} custom={custom} />}
      </div>
    </header>
  );
}

/** The component a frame draws, as the app has it. */
function useCard(id: string): Component | undefined {
  const { app } = usePage();
  return placedComponents(app).find(({ component }) => component.id === id)?.component;
}

/** Says which of the card's lines, scales and highlights have no number in the data they read. */
function LevelGaps({ card }: { readonly card: Component }): ReactNode {
  return useLevels(card).gaps.map((gap) => (
    <p key={gap} className="text-caption text-fg-2">
      {gap}
    </p>
  ));
}

/** Says what the card leaves out: rows past the limit, and what it has no number for. */
function Notices({
  id,
  dataset,
  also = [],
}: Pick<FrameProps, "id" | "dataset" | "also">): ReactNode {
  const { datasets } = usePage();
  const card = useCard(id);
  const cut = (name: string): boolean => isCut(datasets.get(name));
  return (
    <>
      {dataset !== undefined && cut(dataset) ? <p>{CUT_NOTICE}</p> : null}
      {also
        .filter((name) => name !== dataset && cut(name))
        .map((name) => (
          <p key={name}>{cutNotice(name)}</p>
        ))}
      {card === undefined ? null : <LevelGaps card={card} />}
    </>
  );
}

/** What the Python functions behind the card warned of, or undefined when none worked it out. */
function useAnalysis(id: string): readonly string[] | undefined {
  const { datasets } = usePage();
  const card = useCard(id);
  const marks = (card === undefined ? [] : cardDatasets(card)).flatMap((name) => {
    const load = datasets.get(name);
    return load?.state === "loaded" ? (load.value.analysis ?? []) : [];
  });
  return marks.length === 0 ? undefined : [...new Set(marks.flatMap((mark) => mark.warnings))];
}

/** Marks a card that has no title bar to hold the mark. */
function AnalysisNote({ id }: Pick<FrameProps, "id">): ReactNode {
  const warnings = useAnalysis(id);
  return warnings === undefined ? null : (
    <AnalysisLabel note={warnings.length === 0 ? null : warnings.join(" ")} />
  );
}

function menuTitle({ title, bare, id }: FrameProps): string {
  return title ?? (bare === true ? "note" : id);
}
function lookOf({ bare, briefing }: FrameProps): typeof LOOK.titled {
  return bare === true ? LOOK.bare : briefing === true ? LOOK.briefing : LOOK.titled;
}
export function Frame(props: FrameProps): ReactNode {
  const { id, title, dataset, metric, status, gap, custom, children } = props;
  const { datasets, changed, embedded } = usePage();
  const highlighted = useFilterHighlight(id);
  const look = lookOf(props);
  const load = dataset === undefined ? undefined : datasets.get(dataset);
  if (embedded === true) {
    return (
      <section
        data-component={id}
        aria-busy={load?.state === "loading"}
        className="flex h-full min-h-0 min-w-0 flex-col gap-1"
      >
        {status}
        <div className="relative min-h-0 min-w-0 flex-1">{children}</div>
        <Notices id={id} dataset={dataset} also={props.also} />
        <AnalysisNote id={id} />
      </section>
    );
  }
  const card = (
    <section
      data-component={id}
      data-filtered={highlighted}
      // A component the draft on the page changed draws a ring, and nothing inside the card, so
      // the card lays out as it will once published.
      data-changed={changed?.has(id) === true ? true : undefined}
      data-gap={gap === true ? true : undefined}
      aria-busy={load?.state === "loading" ? true : undefined}
      // The chat marks the component the agent points at (chat/point.tsx), which draws a ring.
      // Nothing is wider than the box: a long title wraps, and a wide table scrolls inside it.
      className={`group data-[filtered=true]:ring-1 data-[filtered=true]:ring-line-strong data-[filtered=false]:opacity-50 relative grid h-full min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] ${look.rows} gap-2 overflow-hidden rounded-card ${look.surface} p-4 shadow-card text-card-foreground transition-shadow data-[changed]:ring-2 data-[changed]:ring-warning data-[pointed]:ring-2 data-[pointed]:ring-brand data-[gap]:outline-[1.5px] data-[gap]:-outline-offset-[1.5px] data-[gap]:outline-warning data-[gap]:outline-dashed`}
    >
      <Bar
        id={id}
        title={title}
        dataset={dataset}
        metric={metric}
        status={status}
        custom={custom}
        look={look}
      />
      <div className="flex min-h-0 min-w-0 flex-col gap-2">
        <CardMapping id={id} title={menuTitle(props)}>
          <div className="relative min-h-0 min-w-0 flex-1">{children}</div>
        </CardMapping>
        <Notices id={id} dataset={dataset} also={props.also} />
        {look === LOOK.bare ? <AnalysisNote id={id} /> : null}
      </div>
    </section>
  );
  return (
    <CardMenu id={id} title={menuTitle(props)}>
      {card}
    </CardMenu>
  );
}
