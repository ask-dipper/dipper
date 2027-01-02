// Minimal top toolbar (View, Add slide, Present, Brand, Comments, Share), floating bottom insert dock,
// and contextual selected-element formatting bar for Dipper Slides.
import { useRef, useState, type ReactNode } from "react";
import {
  AlertTriangleIcon,
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  BoldIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  DownloadIcon,
  Grid2x2Icon,
  ImageIcon,
  ItalicIcon,
  LayersIcon,
  Link2Icon,
  LockIcon,
  MessageSquareIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  ShareIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  SquareIcon,
  StickyNoteIcon,
  Trash2Icon,
  TypeIcon,
} from "lucide-react";
import type {
  ResolvedSlideLayout,
  SlideCheckIssue,
  SlideElement,
  TextElement,
} from "@dipper/core/browser";
import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { useCopy } from "../components/copy.ts";
import { fontSizeOf } from "./slide-elements.tsx";

type CopyState = ReturnType<typeof useCopy>["state"];

interface SlidesToolbarProps {
  readonly editable: boolean;
  readonly overview: boolean;
  readonly notesOpen: boolean;
  readonly qaIssues: readonly SlideCheckIssue[];
  readonly showQaBadges: boolean;
  readonly linkCopy: CopyState;
  readonly commentMode?: boolean | undefined;
  readonly openCommentCount?: number | undefined;
  readonly onToggleCommentMode?: (() => void) | undefined;
  readonly brandOpen?: boolean | undefined;
  readonly onToggleBrand?: (() => void) | undefined;
  readonly layouts: readonly ResolvedSlideLayout[];
  readonly frozenLabel?: string | undefined;
  readonly exportStatus?: string | undefined;
  readonly onToggleFreeze?: (() => void) | undefined;
  readonly onToggleNotes: () => void;
  /** Unset while the deck has a draft, since a file is made of the published deck. */
  readonly onExport?: ((format: "pdf" | "png" | "pptx") => void) | undefined;
  readonly onToggleOverview: () => void;
  readonly onPresent: () => void;
  readonly onCopySlideLink: () => void;
  readonly onToggleQaBadges: () => void;
  readonly onAddSlide: (layoutId: string) => void;
  readonly onJumpToIssue: (slideId: string, elementId?: string) => void;
}

const GHOST_BTN =
  "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-label font-medium text-fg-2 transition-colors hover:bg-muted hover:text-foreground";
const GHOST_ACTIVE =
  "inline-flex h-8 items-center gap-1.5 rounded-md bg-muted px-2.5 text-label font-medium text-foreground transition-colors";
const ICON_BTN =
  "inline-flex h-8 items-center justify-center gap-1 rounded-md px-2 text-fg-2 transition-colors hover:bg-muted hover:text-foreground";
const ICON_ACTIVE =
  "inline-flex h-8 items-center justify-center gap-1 rounded-md bg-muted px-2 text-foreground transition-colors";

function LayoutThumbGraphic({ id }: { readonly id: string }): ReactNode {
  if (id === "title" || id === "section") {
    return (
      <div className="flex h-full flex-col justify-center gap-1 p-2">
        <div className="h-1.5 w-3/4 rounded-mark bg-foreground/70" />
        <div className="h-1 w-1/2 rounded-mark bg-muted-foreground/40" />
      </div>
    );
  }
  if (id === "metric_grid" || id === "executive_summary") {
    return (
      <div className="flex h-full flex-col gap-1 p-1.5">
        <div className="h-1 w-1/2 rounded-mark bg-foreground/60" />
        <div className="grid flex-1 grid-cols-3 gap-1">
          <div className="rounded-mark bg-muted" />
          <div className="rounded-mark bg-muted" />
          <div className="rounded-mark bg-muted" />
        </div>
        <div className="h-3 rounded-mark bg-muted/70" />
      </div>
    );
  }
  if (id === "two_column" || id === "chart_takeaway" || id === "table_commentary") {
    return (
      <div className="flex h-full flex-col gap-1 p-1.5">
        <div className="h-1 w-2/3 rounded-mark bg-foreground/60" />
        <div className="grid flex-1 grid-cols-2 gap-1">
          <div className="rounded-mark bg-muted" />
          <div className="rounded-mark bg-muted/60" />
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col gap-1 p-1.5">
      <div className="h-1 w-1/2 rounded-mark bg-foreground/60" />
      <div className="flex-1 rounded-mark bg-muted/50" />
    </div>
  );
}

/** A toolbar button and what it opens, which Esc or a press outside closes. */
function ToolbarMenu({
  button,
  align = "start",
  className,
  children,
}: {
  readonly button: ReactNode;
  readonly align?: "start" | "end";
  readonly className: string;
  readonly children: (close: () => void) => ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={open ? GHOST_ACTIVE : GHOST_BTN}>{button}</PopoverTrigger>
      <PopoverContent align={align} sideOffset={6} className={cn("rounded-card", className)}>
        {children(() => {
          setOpen(false);
        })}
      </PopoverContent>
    </Popover>
  );
}

function AddSlideMenu({
  layouts,
  onPick,
}: {
  readonly layouts: readonly ResolvedSlideLayout[];
  readonly onPick: (layoutId: string) => void;
}): ReactNode {
  return (
    <ToolbarMenu
      className="max-h-96 w-80 overflow-y-auto p-2.5"
      button={
        <>
          <PlusIcon className="size-3.5" />
          Add slide
        </>
      }
    >
      {(close) => (
        <div className="grid grid-cols-3 gap-2">
          {layouts.map((layout) => (
            <button
              key={layout.id}
              type="button"
              onClick={() => {
                onPick(layout.id);
                close();
              }}
              className="group flex flex-col gap-1 text-left"
            >
              <div className="aspect-video w-full overflow-hidden rounded-md border border-border bg-background transition-colors group-hover:border-primary/50">
                <LayoutThumbGraphic id={layout.id} />
              </div>
              <span className="truncate text-caption text-fg-2 group-hover:text-foreground">
                {layout.label}
              </span>
            </button>
          ))}
        </div>
      )}
    </ToolbarMenu>
  );
}

function FreezeMenuRow({
  frozenLabel,
  onClick,
}: {
  readonly frozenLabel?: string | undefined;
  readonly onClick: () => void;
}): ReactNode {
  const isFrozen = frozenLabel !== undefined;
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-label text-foreground hover:bg-muted"
    >
      <span className="inline-flex items-center gap-2">
        {isFrozen ? (
          <LockIcon className="size-3.5 text-fg-2" />
        ) : (
          <RefreshCwIcon className="size-3.5 text-fg-2" />
        )}
        {isFrozen ? "Unfreeze numbers" : "Freeze numbers"}
      </span>
      {isFrozen ? <span className="text-caption text-muted-foreground">{frozenLabel}</span> : null}
    </button>
  );
}

function ViewMenuDataSection(props: {
  readonly editable: boolean;
  readonly frozenLabel?: string | undefined;
  readonly onToggleFreeze?: (() => void) | undefined;
  readonly onClose: () => void;
}): ReactNode {
  if (!props.editable || props.onToggleFreeze === undefined) {
    return null;
  }
  return (
    <div className="mt-1 border-t border-border/60 pt-1">
      <FreezeMenuRow
        frozenLabel={props.frozenLabel}
        onClick={() => {
          props.onToggleFreeze?.();
          props.onClose();
        }}
      />
    </div>
  );
}

type ViewMenuProps = Pick<
  SlidesToolbarProps,
  | "overview"
  | "notesOpen"
  | "showQaBadges"
  | "qaIssues"
  | "editable"
  | "frozenLabel"
  | "onToggleOverview"
  | "onToggleNotes"
  | "onToggleQaBadges"
  | "onToggleFreeze"
  | "onJumpToIssue"
>;

function ViewMenuRow({
  icon,
  label,
  checked,
  onClick,
}: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly checked: boolean;
  readonly onClick: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-label text-foreground hover:bg-muted"
    >
      <span className="inline-flex items-center gap-2">
        {icon}
        {label}
      </span>
      {checked ? <CheckIcon className="size-3.5 text-fg-2" /> : null}
    </button>
  );
}

function ViewQaIssues({
  issues,
  onJump,
}: {
  readonly issues: readonly SlideCheckIssue[];
  readonly onJump: (slideId: string, elementId?: string) => void;
}): ReactNode {
  return (
    <div className="mt-1 max-h-40 divide-y divide-border/60 overflow-y-auto border-t border-border/60 pt-1">
      {issues.map((issue, idx) => (
        <button
          key={`${issue.slideId}-${String(idx)}`}
          type="button"
          onClick={() => {
            onJump(issue.slideId, issue.elementId);
          }}
          className="w-full rounded-md px-2.5 py-1.5 text-left hover:bg-muted"
        >
          <div className="text-caption font-medium text-foreground">
            {issue.slideId} · {issue.code.replaceAll("_", " ")}
          </div>
          <div className="truncate text-caption text-muted-foreground">{issue.message}</div>
        </button>
      ))}
    </div>
  );
}

function ViewMenuItems(props: ViewMenuProps & { readonly onClose: () => void }): ReactNode {
  const count = props.qaIssues.length;
  const qaIcon =
    count === 0 ? (
      <CheckCircle2Icon className="size-3.5" style={{ color: "var(--theme-good)" }} />
    ) : (
      <AlertTriangleIcon className="size-3.5" style={{ color: "var(--theme-warning)" }} />
    );
  return (
    <>
      <ViewMenuRow
        icon={<Grid2x2Icon className="size-3.5 text-fg-2" />}
        label="Slide grid"
        checked={props.overview}
        onClick={() => {
          props.onToggleOverview();
          props.onClose();
        }}
      />
      <ViewMenuRow
        icon={<StickyNoteIcon className="size-3.5 text-fg-2" />}
        label="Speaker notes"
        checked={props.notesOpen}
        onClick={() => {
          props.onToggleNotes();
          props.onClose();
        }}
      />
      <ViewMenuRow
        icon={qaIcon}
        label={`Visual QA${count > 0 ? ` (${String(count)})` : ""}`}
        checked={props.showQaBadges}
        onClick={props.onToggleQaBadges}
      />
      {props.showQaBadges && count > 0 ? (
        <ViewQaIssues
          issues={props.qaIssues}
          onJump={(sid, eid) => {
            props.onJumpToIssue(sid, eid);
            props.onClose();
          }}
        />
      ) : null}
      <ViewMenuDataSection
        editable={props.editable}
        frozenLabel={props.frozenLabel}
        onToggleFreeze={props.onToggleFreeze}
        onClose={props.onClose}
      />
    </>
  );
}

function ViewMenu(props: ViewMenuProps): ReactNode {
  return (
    <ToolbarMenu
      className="w-64 p-1.5"
      button={
        <>
          View
          <ChevronDownIcon className="size-3.5 text-muted-foreground" />
        </>
      }
    >
      {(close) => <ViewMenuItems {...props} onClose={close} />}
    </ToolbarMenu>
  );
}

const EXPORT_FORMATS = [
  { format: "pptx", label: "PowerPoint (.pptx)" },
  { format: "pdf", label: "PDF (16:9 deck)" },
  { format: "png", label: "PNG (current slide)" },
] as const;

const COPY_WORDS: Readonly<Partial<Record<CopyState, string>>> = {
  copied: "Copied",
  failed: "Couldn't copy",
};

function ShareMenu({
  linkCopy,
  exportStatus,
  onCopySlideLink,
  onExport,
}: Pick<
  SlidesToolbarProps,
  "linkCopy" | "exportStatus" | "onCopySlideLink" | "onExport"
>): ReactNode {
  return (
    <ToolbarMenu
      align="end"
      className="w-60 p-1.5"
      button={
        <>
          <ShareIcon className="size-3.5" />
          {COPY_WORDS[linkCopy] ?? exportStatus ?? "Share"}
        </>
      }
    >
      {(close) => (
        <>
          <button
            type="button"
            onClick={() => {
              onCopySlideLink();
              close();
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-label text-foreground hover:bg-muted"
          >
            <Link2Icon className="size-3.5 text-fg-2" />
            Copy slide link
          </button>
          <div className="my-1 border-t border-border/60" />
          <div className="px-2.5 py-1 text-caption text-muted-foreground">Export</div>
          {onExport === undefined ? (
            <p className="px-2.5 pb-1.5 text-caption text-fg-2">
              Publish the deck to download it as a file.
            </p>
          ) : (
            EXPORT_FORMATS.map((item) => (
              <button
                key={item.format}
                type="button"
                onClick={() => {
                  onExport(item.format);
                  close();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-label text-foreground hover:bg-muted"
              >
                <DownloadIcon className="size-3.5 text-fg-2" />
                {item.label}
              </button>
            ))
          )}
        </>
      )}
    </ToolbarMenu>
  );
}

function ToolbarIconButtons({ props }: { readonly props: SlidesToolbarProps }): ReactNode {
  const openComments = props.openCommentCount ?? 0;
  return (
    <>
      <button
        type="button"
        onClick={props.onPresent}
        aria-label="Present"
        title="Present fullscreen"
        className={ICON_BTN}
      >
        <PlayIcon className="size-4" />
      </button>
      {props.editable && props.onToggleBrand !== undefined ? (
        <button
          type="button"
          onClick={props.onToggleBrand}
          aria-label="Brand and layouts"
          aria-pressed={props.brandOpen === true}
          title="Brand, fonts & layouts"
          className={props.brandOpen === true ? ICON_ACTIVE : ICON_BTN}
        >
          <SlidersHorizontalIcon className="size-4" />
        </button>
      ) : null}
      {props.onToggleCommentMode !== undefined ? (
        <button
          type="button"
          onClick={props.onToggleCommentMode}
          aria-label="Comments"
          aria-pressed={props.commentMode === true}
          title="Comments & Ask Dipper"
          className={props.commentMode === true ? ICON_ACTIVE : ICON_BTN}
        >
          <MessageSquareIcon className="size-4" />
          {openComments > 0 ? (
            <span className="text-caption tabular-nums">{String(openComments)}</span>
          ) : null}
        </button>
      ) : null}
    </>
  );
}

export function SlidesToolbar(props: SlidesToolbarProps): ReactNode {
  return (
    <div className="relative flex items-center justify-between gap-2 border-b border-border bg-card px-4 py-1.5">
      <div className="flex items-center gap-1">
        <ViewMenu {...props} />
        {props.editable ? <AddSlideMenu layouts={props.layouts} onPick={props.onAddSlide} /> : null}
        {props.frozenLabel !== undefined ? (
          <span className="ml-1 inline-flex items-center gap-1 rounded-chip bg-muted px-2 py-0.5 text-caption text-fg-2">
            <LockIcon className="size-3" />
            Frozen · {props.frozenLabel}
          </span>
        ) : null}
      </div>
      <div className="flex items-center gap-1">
        <ToolbarIconButtons props={props} />
        <ShareMenu {...props} />
      </div>
    </div>
  );
}

const DOCK_ITEMS = [
  { kind: "text", label: "Add text", icon: <TypeIcon className="size-4" /> },
  { kind: "shape", label: "Add shape", icon: <SquareIcon className="size-4" /> },
] as const;

/** Picks a picture from the person's computer. */
function AddImageButton({ onPick }: { readonly onPick: (file: File) => void }): ReactNode {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={picker}
        type="file"
        hidden
        accept="image/png,image/jpeg,image/svg+xml"
        aria-label="Choose a picture"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file !== undefined) {
            onPick(file);
          }
        }}
      />
      <button
        type="button"
        title="Add image"
        aria-label="Add image"
        onClick={() => picker.current?.click()}
        className={ICON_BTN}
      >
        <ImageIcon className="size-4" />
      </button>
    </>
  );
}

/** What a hand adds to a slide. Dipper adds charts, tables and KPIs, which need a dataset. */
export function FloatingInsertDock({
  commentMode,
  onAddElement,
  onAddImage,
  onAskDipper,
}: {
  readonly onAddImage?: ((file: File) => void) | undefined;
  readonly commentMode: boolean;
  readonly onAddElement: (kind: "text" | "shape") => void;
  readonly onAskDipper: () => void;
}): ReactNode {
  return (
    <div className="mt-4 inline-flex items-center gap-0.5 rounded-full border border-border bg-card px-2 py-1 shadow-pop">
      {DOCK_ITEMS.map((item) => (
        <button
          key={item.kind}
          type="button"
          title={item.label}
          aria-label={item.label}
          onClick={() => {
            onAddElement(item.kind);
          }}
          className={ICON_BTN}
        >
          {item.icon}
        </button>
      ))}
      {onAddImage === undefined ? null : <AddImageButton onPick={onAddImage} />}
      <div className="mx-1 h-4 w-px bg-border" />
      <button
        type="button"
        onClick={onAskDipper}
        className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-label font-medium transition-colors ${commentMode ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted"}`}
      >
        <SparklesIcon className="size-3.5" />
        Ask Dipper
      </button>
    </div>
  );
}

const ALIGN_ITEMS = [
  { align: "left", label: "Align left", icon: <AlignLeftIcon className="size-3.5" /> },
  { align: "center", label: "Align center", icon: <AlignCenterIcon className="size-3.5" /> },
  { align: "right", label: "Align right", icon: <AlignRightIcon className="size-3.5" /> },
] as const;

function FontSizeButtons({
  size,
  onChange,
}: {
  readonly size: number;
  readonly onChange: (next: number) => void;
}): ReactNode {
  return (
    <>
      <button
        type="button"
        aria-label="Decrease font size"
        onClick={() => {
          onChange(Math.max(12, size - 2));
        }}
        className="rounded-md px-1.5 py-0.5 text-caption hover:bg-muted"
      >
        A−
      </button>
      <span className="w-7 text-center text-caption tabular-nums">{String(size)}</span>
      <button
        type="button"
        aria-label="Increase font size"
        onClick={() => {
          onChange(Math.min(120, size + 2));
        }}
        className="rounded-md px-1.5 py-0.5 text-caption hover:bg-muted"
      >
        A+
      </button>
    </>
  );
}

function TextFormatButtons({
  element,
  onUpdate,
}: {
  readonly element: TextElement;
  readonly onUpdate: (patch: Partial<SlideElement>) => void;
}): ReactNode {
  const size = fontSizeOf(element);
  return (
    <>
      <div className="mx-1 h-4 w-px bg-border" />
      <FontSizeButtons
        size={size}
        onChange={(fontSize) => {
          onUpdate({ fontSize });
        }}
      />
      <button
        type="button"
        aria-label="Bold"
        aria-pressed={element.bold === true}
        onClick={() => {
          onUpdate({ bold: !(element.bold === true) });
        }}
        className={`rounded-md p-1 hover:bg-muted ${element.bold === true ? "bg-muted" : ""}`}
      >
        <BoldIcon className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label="Italic"
        aria-pressed={element.italic === true}
        onClick={() => {
          onUpdate({ italic: !(element.italic === true) });
        }}
        className={`rounded-md p-1 hover:bg-muted ${element.italic === true ? "bg-muted" : ""}`}
      >
        <ItalicIcon className="size-3.5" />
      </button>
      {ALIGN_ITEMS.map((item) => (
        <button
          key={item.align}
          type="button"
          aria-label={item.label}
          onClick={() => {
            onUpdate({ align: item.align });
          }}
          className="rounded-md p-1 hover:bg-muted"
        >
          {item.icon}
        </button>
      ))}
    </>
  );
}

/** Contextual floating toolbar for the currently selected slide element. */
export function ElementFormatBar({
  element,
  onUpdate,
  onDuplicate,
  onRemove,
}: {
  readonly element: SlideElement;
  readonly onUpdate: (patch: Partial<SlideElement>) => void;
  readonly onDuplicate: () => void;
  readonly onRemove: () => void;
}): ReactNode {
  const z = element.at.z ?? 1;
  return (
    <div className="inline-flex items-center gap-1 rounded-full border border-border bg-popover px-3 py-1 text-foreground shadow-pop">
      <span className="px-1 text-caption font-medium text-muted-foreground capitalize">
        {element.kind}
      </span>
      {element.kind === "text" ? <TextFormatButtons element={element} onUpdate={onUpdate} /> : null}
      <div className="mx-1 h-4 w-px bg-border" />
      <button
        type="button"
        aria-label="Bring forward"
        onClick={() => {
          onUpdate({ at: { ...element.at, z: z + 1 } });
        }}
        className="rounded-md p-1 hover:bg-muted"
        title="Bring forward"
      >
        <LayersIcon className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label="Duplicate element"
        onClick={onDuplicate}
        className="rounded-md p-1 hover:bg-muted"
        title="Duplicate"
      >
        <CopyIcon className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label="Delete element"
        onClick={onRemove}
        className="rounded-md p-1 text-destructive hover:bg-muted"
        title="Delete"
      >
        <Trash2Icon className="size-3.5" />
      </button>
    </div>
  );
}
