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
import { DraftNote } from "./draft-data-note.tsx";
import { SandboxFrame, type SandboxApi } from "./sandbox-frame.tsx";

export interface CustomAppPageProps {
  readonly app: App;
  readonly title: string;
  readonly heading: ReactNode;
  readonly timezone: string;
  readonly draft: DraftOnPage;
  readonly api: SandboxApi & Pick<Api, "getCustomApp">;
}

function useFullscreen() {
  const [on, setOn] = useState(false);
  const exit = useCallback(() => {
    setOn(false);
  }, []);
  useEffect(() => {
    if (!on) {
      return undefined;
    }
    const onKey = (event: KeyboardEvent): void => {
      // A dialog over the app closes first.
      if (event.key === "Escape" && !event.defaultPrevented) {
        exit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [on, exit]);
  const enter = (): void => {
    setOn(true);
  };
  return { on, enter, exit };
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

/**
 * The app under its header, or alone over the whole window. The app keeps its place in the tree
 * either way, since a frame that moves starts its app again from the top.
 */
function Shell({
  title,
  fullscreen,
  header,
  children,
}: {
  readonly title: string;
  readonly fullscreen: ReturnType<typeof useFullscreen>;
  readonly header: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div
      {...(fullscreen.on ? { role: "region", "aria-label": `${title} full screen` } : {})}
      className={
        fullscreen.on
          ? "fixed inset-0 z-50 flex flex-col bg-background"
          : "flex min-h-[calc(100dvh-var(--chrome,3.5rem))] flex-1 flex-col"
      }
    >
      {fullscreen.on ? null : header}
      {children}
      {fullscreen.on ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="fixed right-4 bottom-4 z-50 gap-1.5 bg-card shadow-pop"
          onClick={fullscreen.exit}
        >
          <Minimize2Icon aria-hidden="true" className="size-3.5" />
          Exit full screen
        </Button>
      ) : null}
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
  const fullscreen = useFullscreen();
  const isDraft = draft.view !== undefined;
  const custom = (draft.view?.app ?? app).custom;
  const versionKey = String(draft.view?.version ?? 0);
  const tables = useCustomTables(api, app.id, isDraft, safetyOpen, draft.view?.customReview);
  const controls = (
    <HeaderControls
      onSafety={() => {
        setSafetyOpen(true);
      }}
      onFullscreen={fullscreen.enter}
    />
  );
  const header = (
    <>
      <CustomAppHeader {...{ title, heading, timezone, draft, controls }} />
      <DraftNote view={draft.view} />
    </>
  );
  return (
    <Shell {...{ title, fullscreen, header }}>
      <SandboxFrame
        appId={app.id}
        title={title}
        isDraft={isDraft}
        versionKey={versionKey}
        api={api}
        onEscape={fullscreen.on ? fullscreen.exit : undefined}
      />
      {custom === undefined ? null : (
        <DataSafetyDialog
          open={safetyOpen}
          onClose={() => {
            setSafetyOpen(false);
          }}
          {...{ title, custom, tables }}
        />
      )}
    </Shell>
  );
}
