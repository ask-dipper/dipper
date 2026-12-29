// Full-page host shell for a custom app (concept/custom-apps.md): app header with Custom app chip,
// Data & safety dialog, immersive full screen toggle, draft/publish lifecycle, and live sandboxed iframe.
import type { App } from "@dipper/core/browser";
import { AppWindowIcon, Maximize2Icon, Minimize2Icon, ShieldCheckIcon } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import type { Api } from "../api.ts";
import { KindChip } from "../components/status-chip.tsx";
import { useLoad } from "../data/load.ts";
import { PageHeading } from "../drafts/heading.tsx";
import type { DraftOnPage } from "../drafts/use-draft.ts";
import { DataSafetyDialog } from "./data-safety-dialog.tsx";
import { DraftDataNote } from "./draft-data-note.tsx";
import { SandboxFrame, type SandboxApi } from "./sandbox-frame.tsx";

export interface CustomAppPageProps {
  readonly app: App;
  readonly title: string;
  readonly heading: ReactNode;
  readonly timezone: string;
  readonly draft: DraftOnPage;
  readonly api: SandboxApi & Pick<Api, "getCustomApp">;
}

function useEscapeExit(active: boolean, onExit: () => void): void {
  useEffect(() => {
    if (!active) {
      return undefined;
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onExit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [active, onExit]);
}

function HeaderControls({
  onSafety,
  onFullscreen,
}: {
  readonly onSafety: () => void;
  readonly onFullscreen: () => void;
}): ReactNode {
  return (
    <div className="flex items-center gap-1">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="gap-1.5 text-fg-2 hover:text-foreground"
        onClick={onSafety}
      >
        <ShieldCheckIcon aria-hidden="true" className="size-3.5" />
        Data &amp; safety
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="gap-1.5 text-fg-2 hover:text-foreground"
        onClick={onFullscreen}
      >
        <Maximize2Icon aria-hidden="true" className="size-3.5" />
        Full screen
      </Button>
    </div>
  );
}

function FullscreenShell({
  title,
  canvas,
  onExit,
}: {
  readonly title: string;
  readonly canvas: ReactNode;
  readonly onExit: () => void;
}): ReactNode {
  return (
    <div
      role="region"
      aria-label={`${title} full screen`}
      className="fixed inset-0 z-50 flex flex-col bg-background"
    >
      {canvas}
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="fixed right-4 bottom-4 z-50 gap-1.5 bg-card shadow-pop"
        onClick={onExit}
      >
        <Minimize2Icon aria-hidden="true" className="size-3.5" />
        Exit full screen
      </Button>
    </div>
  );
}

function CustomAppHeader({
  title,
  heading,
  timezone,
  draft,
  controls,
}: {
  readonly title: string;
  readonly heading: ReactNode;
  readonly timezone: string;
  readonly draft: DraftOnPage;
  readonly controls: ReactNode;
}): ReactNode {
  return (
    <header className="border-b px-6 py-3">
      <PageHeading
        view={draft.view}
        title={title}
        timezone={timezone}
        actions={draft.actions}
        heading={heading}
        status={<KindChip icon={AppWindowIcon}>Custom app</KindChip>}
        toggle={controls}
      />
    </header>
  );
}

/** Marks what the page shows as draft data, for a draft that has tables to save it in. */
function DraftNote({ view }: Pick<DraftOnPage, "view">): ReactNode {
  const tables = view?.app?.custom?.capabilities.tables ?? [];
  return view === undefined || tables.length === 0 ? null : (
    <DraftDataNote published={view.published} />
  );
}

function useCustomTables(
  api: Pick<Api, "getCustomApp">,
  appId: string,
  isDraft: boolean,
  open: boolean,
  fallback: NonNullable<DraftOnPage["view"]>["customReview"],
) {
  const pkg = useLoad(
    useCallback(
      async () => (open ? api.getCustomApp(appId, isDraft) : Promise.resolve(undefined)),
      [api, appId, isDraft, open],
    ),
  );
  return pkg.state === "loaded" && pkg.value !== undefined
    ? pkg.value.tables
    : (fallback?.tables ?? []);
}

export function CustomAppPage({
  app,
  title,
  heading,
  timezone,
  draft,
  api,
}: CustomAppPageProps): ReactNode {
  const [safetyOpen, setSafetyOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const exitFullscreen = useCallback(() => {
    setFullscreen(false);
  }, []);
  useEscapeExit(fullscreen, exitFullscreen);

  const isDraft = draft.view !== undefined;
  const custom = (draft.view?.app ?? app).custom;
  const versionKey = String(draft.view?.version ?? 0);
  const tables = useCustomTables(api, app.id, isDraft, safetyOpen, draft.view?.customReview);
  const canvas = (
    <SandboxFrame
      appId={app.id}
      title={title}
      isDraft={isDraft}
      versionKey={versionKey}
      api={api}
    />
  );
  if (fullscreen) {
    return <FullscreenShell title={title} canvas={canvas} onExit={exitFullscreen} />;
  }
  const controls = (
    <HeaderControls
      onSafety={() => {
        setSafetyOpen(true);
      }}
      onFullscreen={() => {
        setFullscreen(true);
      }}
    />
  );
  return (
    <div className="flex min-h-[calc(100dvh-var(--chrome,3.5rem))] flex-1 flex-col">
      <CustomAppHeader {...{ title, heading, timezone, draft, controls }} />
      <DraftNote view={draft.view} />
      {canvas}
      {custom === undefined ? null : (
        <DataSafetyDialog
          open={safetyOpen}
          onClose={() => {
            setSafetyOpen(false);
          }}
          {...{ title, custom, tables }}
        />
      )}
    </div>
  );
}
