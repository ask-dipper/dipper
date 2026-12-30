// One metric in full (concept/metrics.md, "Metrics page"): its icon, title, description, other
// names, whether higher or lower is better, what its cube splits it by, its targets, and the apps
// that use it. Definitions only, with no live values. An
// admin or a developer gets a button that opens the dialog for its title, description, aliases, and icon.
import { nameInWords, pathOf, type Metric } from "@dipper/core/browser";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  HistoryIcon,
  PencilIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useId, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { Link } from "../../navigation/router.tsx";
import { CARD } from "../../components/card-style.ts";
import { Tag } from "../../components/tag.tsx";
import { CommaList, IconTile } from "./parts.tsx";
import { areaOf } from "../../data/metric-area.ts";

/** A metric's area in words, such as "Sales" for sales.net_revenue. */
const areaName = (name: string): string => nameInWords(areaOf({ name }));

/** For someone who can fix it: the areas whose metrics have this one's title, and the two ways out. */
function SharedTitle({ metric }: { metric: Metric }): ReactNode {
  const areas = [...new Set((metric.sharesTitleWith ?? []).map(areaName))];
  return (
    <p role="note" className="flex gap-2 rounded-md border px-3 py-2 text-caption text-fg-2">
      <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span>
        A metric in {areas.join(" and ")} is also titled “{metric.title}”. A title names one metric:
        give one of them another title, or mark it unlisted if it is a copy.
      </span>
    </p>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }): ReactNode {
  return (
    <>
      <dt className="text-fg-3">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}

/** Which way is good, as a plain label: the arrow says it, not a good or bad color. */
function Direction({ better }: { better: "higher" | "lower" }): ReactNode {
  const Arrow = better === "higher" ? ArrowUpIcon : ArrowDownIcon;
  return (
    <span className="inline-flex items-center gap-1 text-foreground">
      <Arrow className="size-3.5 text-fg-2" aria-hidden="true" />
      {better === "higher" ? "Higher is better" : "Lower is better"}
    </span>
  );
}

/** The dimensions, each with its definition on hover, and any line this cube adds under one. */
function SplitBy({ dimensions }: { dimensions: Metric["splitBy"] }): ReactNode {
  const nuanced = dimensions.filter((dimension) => dimension.nuance !== undefined);
  return (
    <>
      <CommaList
        items={dimensions.map(({ name, title, description }) => ({
          key: name,
          node: <span title={description}>{title}</span>,
        }))}
      />
      {nuanced.length === 0 ? null : (
        <ul className="mt-1.5 flex flex-col gap-1 text-caption text-fg-3">
          {nuanced.map(({ name, title, nuance }) => (
            <li key={name}>
              <span className="font-medium text-fg-2">{title}:</span> {nuance}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Targets({ targets }: { targets: Metric["targets"] }): ReactNode {
  return (
    <ul className="flex flex-col gap-1.5">
      {targets.map(({ name, title, description }) => (
        <li key={name} className="flex flex-col gap-0.5">
          <span className="text-foreground">{title}</span>
          {description === undefined ? null : (
            <span className="text-caption text-fg-3">{description}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

function UsedIn({ apps }: { apps: Metric["apps"] }): ReactNode {
  if (apps.length === 0) {
    return <span className="text-fg-3">No app uses it yet.</span>;
  }
  return (
    <CommaList
      items={apps.map(({ id, title }) => ({
        key: id,
        node: (
          <Link
            href={pathOf({ page: "app", app: id })}
            className="underline decoration-line-strong underline-offset-2 hover:decoration-current"
          >
            {title}
          </Link>
        ),
      }))}
    />
  );
}

function Fields({ metric, source }: { metric: Metric; source: Metric | undefined }): ReactNode {
  const { aliases, better, splitBy, targets, apps } = metric;
  return (
    <dl className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-4 gap-y-3 text-label">
      <Field label="From">
        <span className="text-foreground">{areaName(metric.name)}</span>
      </Field>
      {source === undefined ? null : (
        <Field label="Copy of">
          <span className="text-foreground">
            {source.title}, from {areaName(source.name)}
          </span>
          <p className="mt-0.5 text-caption text-fg-3">
            The same number, kept here to read beside this area’s other metrics.
          </p>
        </Field>
      )}
      {aliases.length === 0 ? null : (
        <Field label="Also called">
          <span className="flex flex-wrap gap-1">
            {aliases.map((alias) => (
              <Tag key={alias}>{alias}</Tag>
            ))}
          </span>
        </Field>
      )}
      {better === undefined ? null : (
        <Field label="Direction">
          <Direction better={better} />
        </Field>
      )}
      {splitBy.length === 0 ? null : (
        <Field label="Split by">
          <SplitBy dimensions={splitBy} />
        </Field>
      )}
      {targets.length === 0 ? null : (
        <Field label="Targets">
          <Targets targets={targets} />
        </Field>
      )}
      <Field label="Used in">
        <UsedIn apps={apps} />
      </Field>
    </dl>
  );
}

interface MetricDetailProps {
  readonly metric: Metric;
  /** The metric this one copies, when the person can see it. */
  readonly source?: Metric | undefined;
  /** Opens the dialog that edits the title, description, aliases, and icon. Left out, there is no button. */
  readonly onEdit?: (() => void) | undefined;
  /** Opens the metric's published versions. Left out, there is no button. */
  readonly onHistory?: (() => void) | undefined;
}

/** The buttons under the metric, for the people who may change it. */
function Actions({
  onEdit,
  onHistory,
}: Pick<MetricDetailProps, "onEdit" | "onHistory">): ReactNode {
  if (onEdit === undefined && onHistory === undefined) {
    return null;
  }
  return (
    <div className="flex flex-wrap gap-2">
      {onEdit === undefined ? null : (
        <Button type="button" variant="outline" size="sm" onClick={onEdit}>
          <PencilIcon aria-hidden="true" />
          Edit wording
        </Button>
      )}
      {onHistory === undefined ? null : (
        <Button type="button" variant="outline" size="sm" onClick={onHistory}>
          <HistoryIcon aria-hidden="true" />
          History
        </Button>
      )}
    </div>
  );
}

export function MetricDetail({ metric, source, onEdit, onHistory }: MetricDetailProps): ReactNode {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={cn(CARD, "flex flex-col gap-4 p-5 lg:sticky lg:top-20")}
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <IconTile name={metric.icon} large />
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 id={id} className="text-headline font-bold tracking-tight text-foreground">
              {metric.title}
            </h2>
            {metric.unlisted === true ? <Tag>Unlisted</Tag> : null}
          </div>
        </div>
        {metric.description === undefined ? null : (
          <p className="text-body text-fg-2">{metric.description}</p>
        )}
        {metric.nuance === undefined ? null : (
          <p className="text-label text-fg-3">{metric.nuance}</p>
        )}
      </div>
      {onEdit === undefined || metric.sharesTitleWith === undefined ? null : (
        <SharedTitle metric={metric} />
      )}
      <Fields metric={metric} source={source} />
      <Actions onEdit={onEdit} onHistory={onHistory} />
    </section>
  );
}
