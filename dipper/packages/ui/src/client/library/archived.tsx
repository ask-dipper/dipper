// Archived apps, for editors (concept/apps.md#archive): who archived each and when, with
// Restore. A restored one leaves this list and goes back where it was.
import { pathOf, type AppSummary } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { useAction } from "../data/action.ts";
import type { Load } from "../data/load.ts";
import { Link } from "../navigation/router.tsx";
import { CardError } from "../states/tile-states.tsx";
import { RowsCard, RowsSkeleton } from "./app-rows.tsx";
import { Tile } from "../components/look.tsx";
import { EmptyCard } from "./listing.tsx";
import { dayOf } from "../data/when.ts";

import type { Clock } from "../data/clock.ts";

/** An archived app. */
export type ArchivedItem = Pick<AppSummary, "id" | "title" | "icon" | "color" | "archived" | "can">;

interface ArchivedProps {
  readonly archived: Load<readonly ArchivedItem[]>;
  /** Brings an app back. Rejects with the command's error. */
  readonly restore: (item: ArchivedItem) => Promise<void>;
  readonly restoring: ReadonlySet<string>;
  /** The one restored last, to say so. */
  readonly restored?: ArchivedItem | undefined;
  readonly clock: Clock;
}

function note(app: ArchivedItem, { now, timezone }: Clock): string {
  return app.archived === undefined
    ? "Archived"
    : `Archived by ${app.archived.by} on ${dayOf(app.archived.at, now, timezone)}`;
}

function ArchivedRow(props: { app: ArchivedItem } & Omit<ArchivedProps, "archived">): ReactNode {
  const { app, restore, restoring, clock } = props;
  const { busy, problem, run } = useAction({ again: true });
  const pending = busy || restoring.has(app.id);
  const onRestore = (): void => {
    run(async () => restore(app));
  };
  return (
    <li className="flex items-center gap-3.5 px-4 py-3">
      <Tile look={app} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span data-title className="truncate text-[14px] font-semibold text-fg-2">
          {app.title}
        </span>
        <span className="truncate text-[13px] text-fg-3">{note(app, clock)}</span>
        {problem === undefined ? null : (
          <span role="alert" className="text-[12.5px] text-destructive">
            {problem}
          </span>
        )}
      </span>
      {app.can.restore ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending}
          aria-label={`Restore ${app.title}`}
          onClick={onRestore}
        >
          {pending ? "Restoring…" : "Restore"}
        </Button>
      ) : null}
    </li>
  );
}

function Restored({ app }: { app: ArchivedItem | undefined }): ReactNode {
  return (
    <p role="status" className="text-[13px] text-fg-2 empty:hidden">
      {app === undefined ? null : (
        <>
          Restored {app.title}.{" "}
          <Link
            href={pathOf({ page: "app", app: app.id })}
            className="font-medium text-brand-strong"
          >
            Open it
          </Link>
        </>
      )}
    </p>
  );
}

function List({ archived, ...rest }: ArchivedProps): ReactNode {
  switch (archived.state) {
    case "loading":
      return <RowsSkeleton />;
    case "failed":
      return (
        <CardError
          message={archived.message}
          onRetry={archived.retry}
          heading="Couldn’t load the archive."
        />
      );
    case "loaded":
      return archived.value.length === 0 ? (
        <EmptyCard
          title="Nothing is archived."
          detail="Archived apps show here, where editors can restore them."
        />
      ) : (
        <RowsCard>
          {archived.value.map((app) => (
            <ArchivedRow key={app.id} app={app} {...rest} />
          ))}
        </RowsCard>
      );
  }
}

export function Archived(props: ArchivedProps): ReactNode {
  const count = props.archived.state === "loaded" ? props.archived.value.length : undefined;
  return (
    <>
      <h2 className="text-[18px] font-semibold tracking-tight text-foreground">
        Archived{" "}
        {count === undefined ? null : (
          <span className="text-[14px] font-normal text-fg-3">{count}</span>
        )}
      </h2>
      <p className="-mt-2 text-[13px] text-fg-2">
        Archived apps are hidden from everyone. Restoring one puts it back where it was.
      </p>
      <Restored app={props.restored} />
      <List {...props} />
    </>
  );
}
