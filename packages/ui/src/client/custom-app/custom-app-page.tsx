// Full-page host shell for a custom app (concept/custom-apps.md): app header with Custom app chip,
// Data & safety dialog, immersive full screen toggle, draft/publish lifecycle, and live sandboxed iframe.
import type { App } from "@dipper/core/browser";
import {
  AppWindowIcon,
  Maximize2Icon,
  MessageCircleIcon,
  Minimize2Icon,
  ShieldCheckIcon,
} from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { Api } from "../api.ts";
import { STATUS_CHIP } from "../components/status-chip.tsx";
import { useLoad } from "../data/load.ts";
import { DraftHeading } from "../drafts/heading.tsx";
import type { DraftOnPage } from "../drafts/use-draft.ts";
import { usePageChat } from "../page-chat.ts";
import { DataSafetyDialog } from "./data-safety-dialog.tsx";
import { SandboxFrame, type SandboxApi } from "./sandbox-frame.tsx";

export interface CustomAppPageProps {
  readonly app: App;
  readonly title: string;
  readonly heading: ReactNode;
  readonly timezone: string;
  readonly draft: DraftOnPage;
  readonly editor: boolean;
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
  title,
  editor,
  onSafety,
  onFullscreen,
}: {
  readonly title: string;
  readonly editor: boolean;
  readonly onSafety: () => void;
  readonly onFullscreen: () => void;
}): ReactNode {
  const ask = usePageChat()?.ask;
  return (
    <div className="flex items-center gap-1">
      {editor && ask !== undefined ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="gap-1.5 text-fg-2 hover:text-foreground"
          onClick={() => {
            ask({ text: `Let's edit the custom app ${title}.` });
          }}
        >
          <MessageCircleIcon aria-hidden="true" className="size-3.5" />
          Ask Dipper
        </Button>
      ) : null}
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

function CustomAppMark(): ReactNode {
  return (
    <span className={cn(STATUS_CHIP, "gap-1 border text-fg-2")}>
      <AppWindowIcon aria-hidden="true" className="size-3" />
      Custom app
    </span>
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
      {draft.view === undefined ? (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 items-center gap-3">
            {heading}
            <CustomAppMark />
          </div>
          {controls}
        </div>
      ) : (
        <DraftHeading
          view={draft.view}
          title={title}
          timezone={timezone}
          actions={draft.actions}
          heading={heading}
          status={<CustomAppMark />}
          toggle={controls}
        />
      )}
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
  editor,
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
      title={title}
      editor={editor}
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
