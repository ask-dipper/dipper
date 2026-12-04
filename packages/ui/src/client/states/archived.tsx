// The page for a link to an archived app (concept/apps.md#archive): who archived it and when,
// and Restore for editors.
import { Problem } from "../components/problem.tsx";
import type { ArchivedApp } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { useAction } from "../data/action.ts";
import { dayOf } from "../data/when.ts";
import type { Clock } from "../data/clock.ts";
import { usePageTitle } from "./title.ts";
import { APPS_PATH } from "./unavailable.tsx";

interface ArchivedPageProps {
  readonly clock: Clock;
  /** Who archived it, as the app's file says. */
  readonly by: string;
  /** When, as an ISO date or time. */
  readonly at: string;
  /** Whether the person is an editor, who gets Restore. */
  readonly canRestore: boolean;
  readonly onRestore: () => void;
  readonly busy?: boolean;
  /** Why Restore failed, such as a sign-in the change needs. */
  readonly problem?: string | undefined;
}

export function ArchivedPage(props: ArchivedPageProps): ReactNode {
  const { by, at, canRestore, onRestore, busy, problem } = props;
  usePageTitle("Archived");
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-xl font-semibold">This app was archived</h1>
      <p className="text-sm text-fg-2">
        {by} archived it on{" "}
        <time dateTime={at}>{dayOf(at, props.clock.now, props.clock.timezone)}</time>.
      </p>
      <Problem text={problem} className="text-sm text-destructive" />
      <div className="mt-2 flex items-center gap-2">
        {canRestore ? (
          <Button type="button" onClick={onRestore} disabled={busy}>
            Restore
          </Button>
        ) : null}
        <Button asChild variant="outline">
          <a href={APPS_PATH}>Back to Apps</a>
        </Button>
      </div>
    </main>
  );
}

interface ArchivedRestoreProps {
  readonly clock: Clock;
  /** The archived app: who archived it and when, and whether the person may restore it. */
  readonly item: Pick<ArchivedApp, "id" | "archived" | "can">;
  /** Brings it back by its id. */
  readonly restore: (id: string) => Promise<unknown>;
  /** Opens the page again once it is back. */
  readonly reopen: () => void;
}

/** Who archived it and when. Restore brings it back, and the page opens it again. */
export function ArchivedRestore(props: ArchivedRestoreProps): ReactNode {
  const { item, restore, reopen } = props;
  const { busy, problem, run } = useAction();
  const onRestore = (): void => {
    run(async () => {
      await restore(item.id);
      reopen();
    });
  };
  return (
    <ArchivedPage
      clock={props.clock}
      by={item.archived.by}
      at={item.archived.at}
      canRestore={item.can.restore}
      onRestore={onRestore}
      busy={busy}
      problem={problem}
    />
  );
}
