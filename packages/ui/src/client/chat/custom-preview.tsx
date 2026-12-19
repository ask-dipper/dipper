// Chat → Split-pane live preview for custom apps (concept/custom-apps.md):
// a compact transcript card plus the side-by-side interactive sandbox pane beside chat.
import type { CustomAppPreview } from "@dipper/agent/browser";
import { AppWindowIcon, ExternalLinkIcon, PanelRightOpenIcon, XIcon } from "lucide-react";
import { createContext, useContext, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { api as dipperApi } from "../api.ts";
import { STATUS_CHIP } from "../components/status-chip.tsx";
import { SandboxFrame, type SandboxApi } from "../custom-app/sandbox-frame.tsx";
import { navigate } from "../navigation/router.tsx";

interface PreviewContextValue {
  readonly open: (preview: CustomAppPreview) => void;
  readonly close: () => void;
  readonly active: CustomAppPreview | undefined;
}

const CustomPreviewContext = createContext<PreviewContextValue | undefined>(undefined);

export function CustomPreviewProvider({
  value,
  children,
}: {
  readonly value: PreviewContextValue;
  readonly children: ReactNode;
}): ReactNode {
  return <CustomPreviewContext.Provider value={value}>{children}</CustomPreviewContext.Provider>;
}

/** Compact card rendered in the chat transcript whenever Dipper creates or updates a custom app draft. */
export function CustomPreviewCard({ preview }: { readonly preview: CustomAppPreview }): ReactNode {
  const ctx = useContext(CustomPreviewContext);
  const isOpen = ctx?.active?.app === preview.app && ctx.active.version === preview.version;
  return (
    <section
      aria-label={`Custom app preview: ${preview.title}`}
      className="flex min-w-0 flex-col gap-3 rounded-panel border bg-background p-4 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className={cn(STATUS_CHIP, "gap-1 border text-fg-2")}>
            <AppWindowIcon aria-hidden="true" className="size-3" />
            Custom app
          </span>
          <span className="text-[12px] text-fg-3">
            {preview.published
              ? `Draft v${String(preview.version)}`
              : `Unpublished · v${String(preview.version)}`}
          </span>
        </div>
      </div>
      <div className="flex flex-col gap-0.5">
        <h3 className="truncate text-[14px] font-semibold text-foreground">{preview.title}</h3>
        <p className="text-[12.5px] text-fg-2">
          Interactive sandbox preview ready beside chat, or open full page to review and publish.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {ctx === undefined ? null : (
          <Button
            type="button"
            size="sm"
            variant={isOpen ? "secondary" : "default"}
            className="gap-1.5"
            onClick={() => {
              ctx.open(preview);
            }}
          >
            <PanelRightOpenIcon aria-hidden="true" className="size-3.5" />
            {isOpen ? "Showing in preview" : "Open live preview"}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="gap-1.5"
          onClick={() => {
            ctx?.close();
            navigate(preview.path);
          }}
        >
          <ExternalLinkIcon aria-hidden="true" className="size-3.5" />
          Open full page
        </Button>
      </div>
    </section>
  );
}

function PreviewHeader({
  preview,
  onClose,
  onOpenFullPage,
}: {
  readonly preview: CustomAppPreview;
  readonly onClose: () => void;
  readonly onOpenFullPage: (path: string) => void;
}): ReactNode {
  return (
    <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
      <div className="flex min-w-0 items-center gap-2">
        <span className={cn(STATUS_CHIP, "gap-1 border text-fg-2")}>
          <AppWindowIcon aria-hidden="true" className="size-3" />
          Live preview
        </span>
        <span className="truncate text-[13.5px] font-semibold text-foreground">
          {preview.title}
        </span>
        <span className="text-[12px] text-fg-3">v{String(preview.version)}</span>
      </div>
      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          size="sm"
          variant="default"
          className="gap-1.5"
          onClick={() => {
            onOpenFullPage(preview.path);
          }}
        >
          <ExternalLinkIcon aria-hidden="true" className="size-3.5" />
          {preview.published ? "Review & publish" : "Save & publish as app"}
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="Close live preview"
          onClick={onClose}
        >
          <XIcon aria-hidden="true" className="size-4" />
        </Button>
      </div>
    </header>
  );
}

/** Side-by-side live sandbox pane beside the conversation during chat-to-app creation. */
export function CustomPreviewPane({
  preview,
  onClose,
  onOpenFullPage,
  api = dipperApi,
}: {
  readonly preview: CustomAppPreview;
  readonly onClose: () => void;
  readonly onOpenFullPage: (path: string) => void;
  readonly api?: SandboxApi;
}): ReactNode {
  return (
    <section
      aria-label={`Live preview: ${preview.title}`}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
    >
      <PreviewHeader preview={preview} onClose={onClose} onOpenFullPage={onOpenFullPage} />
      <SandboxFrame
        appId={preview.app}
        title={preview.title}
        isDraft
        versionKey={String(preview.version)}
        api={api}
      />
    </section>
  );
}
