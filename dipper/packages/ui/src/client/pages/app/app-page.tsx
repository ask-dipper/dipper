// Start the app, theme and calendar reads with the renderer. Opening the app counts as
// a visit, so read it once here, only after navigating to its page.
import { inputsFromSearch } from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import { api as dipperApi } from "../../api.ts";
import { useToast } from "../../components/toast.tsx";
import { SandboxFrame } from "../../custom-app/sandbox-frame.tsx";
import { hasCode } from "../../data/load.ts";
import { draftReads } from "../../drafts/draft-reads.ts";
import { useSearch } from "../../navigation/location.tsx";
import { openWithDraft } from "../../drafts/open.ts";
import { Opening } from "../../states/opening.tsx";
import type { PageApi, Reopen } from "./opened-app.tsx";

interface AppPageProps {
  readonly id: string;
  readonly api?: PageApi;
}

export function AppPage({ id, api = dipperApi }: AppPageProps): ReactNode {
  const address = useSearch();
  const search = new URLSearchParams(address);
  // Restoring an archived app, and publishing or discarding a draft, open it afresh.
  const [opened, setOpened] = useState(0);
  // The toast sits outside the opened page, so it stays while the page opens again.
  const [toast, showToast] = useToast();
  const reopen = useCallback<Reopen>(
    (said) => {
      setOpened((count) => count + 1);
      if (said !== undefined) {
        showToast(said.text, said.ms === undefined ? { success: true } : { ms: said.ms });
      }
    },
    [showToast],
  );
  if (search.get("slidesExport") === "1") {
    return <SlidesExportCapture id={id} api={api} address={address} />;
  }
  if (search.get("summaryCapture") === "1" || search.get("summaryCached") === "1") {
    return (
      <SummaryCapture
        id={id}
        api={api}
        draft={search.get("summaryDraft") === "1"}
        publishedCubes={search.get("publishedCubes") === "1"}
      />
    );
  }
  const capture = search.get("customCapture");
  if (capture === "draft" || capture === "published") {
    return (
      <div data-app="" className="fixed inset-0 z-50 flex flex-col bg-background">
        <SandboxFrame appId={id} api={api} title={id} isDraft={capture === "draft"} capture />
      </div>
    );
  }
  return (
    <>
      <OpenedPage key={`${id}:${String(opened)}`} id={id} api={api} reopen={reopen} />
      {toast}
    </>
  );
}

/** The deck for a file: drawn once its numbers are read, so none is missing from it. */
function SlidesExportCapture({
  id,
  api,
  address,
}: Required<AppPageProps> & { readonly address: string }): ReactNode {
  const open = useCallback(async () => {
    const [app, { weekStart }, { SlidesExportView }, { readSlideTables }] = await Promise.all([
      api.getApp(id),
      api.calendar(),
      import("../../slides/slides-export-view.tsx"),
      import("../../slides/slide-tables.ts"),
    ]);
    if (!("layout" in app) || app.slides === undefined) {
      return undefined;
    }
    const { slides } = app;
    const inputs = inputsFromSearch(app, new URLSearchParams(address), weekStart);
    const names = slides.frozen === undefined ? Object.keys(app.datasets ?? {}) : [];
    const datasets = await readSlideTables(
      names,
      async (name) => api.runDataset(id, name, inputs),
      (error) => hasCode(error, "restricted"),
    );
    return { slides, datasets, SlidesExportView };
  }, [address, api, id]);
  const slideId = new URLSearchParams(address).get("slide") ?? undefined;
  return (
    <Opening api={api} open={open}>
      {(deck) =>
        deck === undefined ? null : (
          <deck.SlidesExportView deck={deck.slides} datasets={deck.datasets} slideId={slideId} />
        )
      }
    </Opening>
  );
}

/** Headless reads must use the requested version, never an unrelated draft the editor sees. */
function SummaryCapture({
  id,
  api,
  draft,
  publishedCubes,
}: Required<AppPageProps> & { draft: boolean; publishedCubes: boolean }): ReactNode {
  const open = useCallback(async () => {
    const [app, { AppView }, { AppHeading }] = await Promise.all([
      draft ? api.getDraft(id, publishedCubes).then((view) => view.app) : api.getApp(id),
      import("../../app-view/app-view.tsx"),
      import("./app-heading.tsx"),
    ]);
    return { app, AppView, AppHeading, reads: draft ? draftReads(api, { publishedCubes }) : api };
  }, [id, api, draft, publishedCubes]);
  return (
    <Opening api={api} open={open}>
      {({ app, AppView, AppHeading, reads }, setting) =>
        app !== null && "layout" in app ? (
          <AppView
            app={app}
            api={reads}
            heading={<AppHeading title={app.title} look={app} />}
            {...setting}
          />
        ) : null
      }
    </Opening>
  );
}

type OpenedPageProps = Required<AppPageProps> & { reopen: Reopen };

function OpenedPage({ id, api, reopen }: OpenedPageProps) {
  const open = useCallback(
    async () => Promise.all([openWithDraft(api, id), import("./opened-app.tsx")]),
    [api, id],
  );
  return (
    <Opening api={api} open={open}>
      {([opened, { OpenedApp }], setting) => (
        <OpenedApp opened={opened} id={id} api={api} reopen={reopen} setting={setting} />
      )}
    </Opening>
  );
}
