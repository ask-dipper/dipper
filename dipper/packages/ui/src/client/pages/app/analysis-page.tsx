// An analysis's page (concept/analyses.md): its steps as published, or as its draft has them for
// whoever may edit it, with Run all and Edit in its heading.
import type { App } from "@dipper/core/browser";
import { LoaderCircleIcon, PlayIcon } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import type { Api, AppApi } from "../../api.ts";
import { AppView } from "../../app-view/app-view.tsx";
import { draftReads } from "../../drafts/draft-reads.ts";
import { PageHeading } from "../../drafts/heading.tsx";
import type { DraftOnPage } from "../../drafts/use-draft.ts";
import { withEveryStep } from "../../analysis/steps.ts";
import { RunsProvider, useAnalysisRuns, type Runs } from "../../analysis/use-runs.ts";
import { EditToggle, useEditMode } from "../../layout/edit/mode.tsx";
import type { Setting } from "../../states/opening.tsx";

interface AnalysisPageProps extends Setting {
  readonly id: string;
  /** The published analysis, or undefined for one that was never published. */
  readonly app: App | undefined;
  /** Whether the person can edit it, and so run it. */
  readonly editor: boolean;
  readonly draft: DraftOnPage;
  readonly title: string;
  readonly heading: ReactNode;
  readonly api: AppApi & Pick<Api, "runAnalysis">;
}

/** Run all, for whoever may edit the analysis, with Edit, which also opens each step to change. */
function Tools({
  hasSteps,
  editing,
  setEditing,
  runs,
}: {
  readonly hasSteps: boolean;
  readonly editing: boolean;
  readonly setEditing: (on: boolean) => void;
  readonly runs: Runs;
}): ReactNode {
  return (
    <>
      {hasSteps ? <RunAll {...runs} /> : null}
      <EditToggle show on={editing} onChange={setEditing} quiet />
    </>
  );
}

function RunAll({ running, run }: Runs): ReactNode {
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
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

export function AnalysisPage(props: AnalysisPageProps): ReactNode {
  const { id, app: published, draft, editor, title, heading, api, ...page } = props;
  const { view, actions } = draft;
  const app = view?.app ?? published;
  const drafting = view !== undefined;
  const [editing, setEditing] = useEditMode(editor, drafting);
  const reads = useMemo(() => (drafting ? draftReads(api) : api), [api, drafting]);
  const { api: read, runs } = useAnalysisRuns({
    app: id,
    draft,
    reads,
    runAnalysis: api.runAnalysis,
  });
  const shown = useMemo(() => app && withEveryStep(app), [app]);
  const hasSteps = Object.keys(app?.datasets ?? {}).length > 0;
  const head = (
    <PageHeading
      view={view}
      title={title}
      timezone={page.timezone}
      actions={actions}
      heading={heading}
      toggle={
        editor ? (
          <Tools hasSteps={hasSteps} editing={editing} setEditing={setEditing} runs={runs} />
        ) : null
      }
    />
  );
  if (shown === undefined) {
    return <div className="p-6">{head}</div>;
  }
  return (
    <RunsProvider value={editing ? runs : undefined}>
      <AppView key={shown.id} app={shown} api={read} canEdit={editor} heading={head} {...page} />
    </RunsProvider>
  );
}
