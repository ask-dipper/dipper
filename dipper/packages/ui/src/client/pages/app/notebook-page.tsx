// A notebook's page (concept/notebooks.md): its draft's steps, with Run all in its heading. Notebooks
// aren't published yet, so there is only ever a draft to show.
import type { App } from "@dipper/core/browser";
import { LoaderCircleIcon, PlayIcon } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import type { Api, AppApi } from "../../api.ts";
import { AppView } from "../../app-view/app-view.tsx";
import { draftReads } from "../../drafts/draft-reads.ts";
import { PageHeading } from "../../drafts/heading.tsx";
import type { DraftOnPage } from "../../drafts/use-draft.ts";
import { drawKey } from "../../layout/edit/draw-key.ts";
import { withEveryStep } from "../../notebook/steps.ts";
import { RunsProvider, useNotebookRuns, type Runs } from "../../notebook/use-runs.ts";
import type { Setting } from "../../states/opening.tsx";

interface NotebookPageProps extends Setting {
  readonly app: App;
  readonly draft: DraftOnPage;
  readonly title: string;
  readonly heading: ReactNode;
  readonly api: AppApi & Pick<Api, "runNotebook">;
}

function RunAll({ running, run }: Runs): ReactNode {
  return (
    <Button
      type="button"
      size="sm"
      disabled={running !== undefined}
      onClick={() => {
        run();
      }}
    >
      {running === null ? <LoaderCircleIcon className="motion-safe:animate-spin" /> : <PlayIcon />}
      Run all
    </Button>
  );
}

export function NotebookPage(props: NotebookPageProps): ReactNode {
  const { app, draft, title, heading, api, ...page } = props;
  const { view, actions } = draft;
  const reads = useMemo(() => draftReads(api), [api]);
  const { api: read, runs } = useNotebookRuns(app.id, reads, api.runNotebook);
  const shown = useMemo(() => withEveryStep(app), [app]);
  const hasSteps = Object.keys(app.datasets ?? {}).length > 0;
  return (
    <RunsProvider value={runs}>
      <AppView
        key={drawKey(shown)}
        app={shown}
        api={read}
        canEdit
        heading={
          <PageHeading
            view={view}
            title={title}
            timezone={page.timezone}
            actions={actions}
            heading={heading}
            toggle={hasSteps ? <RunAll {...runs} /> : null}
          />
        }
        {...page}
      />
    </RunsProvider>
  );
}
