// PowerPoint (.pptx) upload & extraction tab inside the Brand & Layouts studio drawer.
import { useState, type ReactNode } from "react";
import { CheckCircle2Icon, FileUpIcon, LayersIcon, SparklesIcon } from "lucide-react";
import {
  importSlidesPptx,
  type ImportedPptxDeck,
  type SlideTheme,
  type WorkspaceSlideLibrary,
  type WorkspaceSlideTheme,
} from "@dipper/core/browser";
import { errorMessage } from "../data/load.ts";

interface PptxImportTabProps {
  readonly library: WorkspaceSlideLibrary;
  readonly onApplyTheme: (theme: SlideTheme) => void;
  readonly onChangeLibrary: (next: WorkspaceSlideLibrary) => void;
  /** Puts the file's slides in the draft, or rejects with why it can't. */
  readonly onImportDeck?: ((file: File) => Promise<void>) | undefined;
}

function slugId(raw: string, fallback: string): string {
  const cleaned = raw
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "_")
    .replaceAll(/^_+|_+$/g, "");
  return cleaned === "" || !/^[a-z]/.test(cleaned) ? fallback : cleaned.slice(0, 40);
}

function SwatchDots({ theme }: { readonly theme: SlideTheme }): ReactNode {
  const swatches = [theme.background, theme.surface, theme.ink, theme.accent].filter(
    (c): c is string => c !== undefined,
  );
  return (
    <div className="flex items-center gap-1">
      {swatches.map((hex, i) => (
        <span
          key={String(i)}
          className="size-3.5 rounded-full border border-border"
          style={{ backgroundColor: hex }}
        />
      ))}
    </div>
  );
}

function ExtractedActions({
  slideCount,
  status,
  onSaveBrand,
  onLoadSlides,
}: {
  readonly slideCount: number;
  readonly status: string | undefined;
  readonly onSaveBrand: () => void;
  readonly onLoadSlides: (() => void) | undefined;
}): ReactNode {
  return (
    <>
      <div className="flex flex-col gap-1.5 pt-1">
        <button
          type="button"
          onClick={onSaveBrand}
          className="inline-flex items-center justify-center gap-1.5 rounded-control border border-border bg-card px-2.5 py-1.5 text-caption font-medium text-foreground hover:bg-muted"
        >
          <SparklesIcon className="size-3.5" />
          Apply brand &amp; save layouts
        </button>
        {onLoadSlides === undefined ? null : (
          <button
            type="button"
            onClick={onLoadSlides}
            className="inline-flex items-center justify-center gap-1.5 rounded-control bg-primary px-2.5 py-1.5 text-caption font-medium text-primary-foreground"
          >
            <LayersIcon className="size-3.5" />
            Replace slides with these {slideCount}
          </button>
        )}
      </div>
      {status !== undefined ? (
        <div
          className="inline-flex items-center gap-1 text-caption"
          style={{ color: "var(--theme-good)" }}
        >
          <CheckCircle2Icon className="size-3.5" />
          {status}
        </div>
      ) : null}
    </>
  );
}

function ExtractedPreview({
  imported,
  status,
  onSaveBrand,
  onLoadSlides,
}: {
  readonly imported: ImportedPptxDeck;
  readonly status: string | undefined;
  readonly onSaveBrand: () => void;
  readonly onLoadSlides: (() => void) | undefined;
}): ReactNode {
  return (
    <div className="flex flex-col gap-2 rounded-card border border-border bg-background p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-caption font-semibold text-foreground">
          {imported.title}
        </span>
        <SwatchDots theme={imported.theme} />
      </div>
      <div className="grid grid-cols-2 gap-1 text-caption text-muted-foreground">
        <span>
          {imported.summary.slideCount} slides · {imported.summary.layoutCount} layouts
        </span>
        <span>
          {imported.summary.chartCount} charts · {imported.summary.tableCount} tables
        </span>
      </div>
      {imported.summary.fonts.length > 0 ? (
        <div className="text-caption text-fg-2">
          Fonts:{" "}
          <span className="font-medium text-foreground">{imported.summary.fonts.join(", ")}</span>
        </div>
      ) : null}
      <ExtractedActions
        slideCount={imported.summary.slideCount}
        status={status}
        onSaveBrand={onSaveBrand}
        onLoadSlides={onLoadSlides}
      />
    </div>
  );
}

function mergeImportedBrand(
  library: WorkspaceSlideLibrary,
  imported: ImportedPptxDeck,
): { next: WorkspaceSlideLibrary; addedLayouts: number } {
  const id = slugId(imported.title, `imported_${String(library.themes.length + 1)}`);
  const themeEntry: WorkspaceSlideTheme = {
    id,
    name: `${imported.title} (Imported)`,
    description: "Extracted fonts & palette from .pptx",
    theme: imported.theme,
  };
  const existingIds = new Set(library.layouts.map((l) => l.id));
  const newLayouts = imported.layouts.filter((l) => !existingIds.has(l.id));
  return {
    next: {
      ...library,
      themes: [...library.themes.filter((t) => t.id !== id), themeEntry],
      layouts: [...library.layouts, ...newLayouts],
    },
    addedLayouts: newLayouts.length,
  };
}

function FileDropZone({
  onPick,
}: {
  readonly onPick: (file: File | undefined) => void;
}): ReactNode {
  return (
    <label className="flex cursor-pointer flex-col items-center gap-1.5 rounded-card border border-dashed border-border bg-background px-3 py-4 text-center hover:bg-muted/30">
      <FileUpIcon className="size-5 text-muted-foreground" />
      <span className="text-caption font-medium text-foreground">
        Drop or pick a PowerPoint (.pptx)
      </span>
      <span className="text-caption text-muted-foreground">
        Extracts fonts, colors, layouts, charts, tables &amp; slides
      </span>
      <input
        type="file"
        accept=".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation"
        className="hidden"
        onChange={(event) => {
          onPick(event.target.files?.[0]);
        }}
      />
    </label>
  );
}

/** The file picked, what it holds, and what the tab says about it. */
function usePickedDeck(onImportDeck: PptxImportTabProps["onImportDeck"]) {
  const [picked, setPicked] = useState<{
    readonly file: File;
    readonly imported: ImportedPptxDeck;
  }>();
  const [error, setError] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<string | undefined>(undefined);
  const handleFile = async (file: File | undefined): Promise<void> => {
    if (file === undefined) {
      return;
    }
    setError(undefined);
    setStatus(undefined);
    try {
      const imported = await importSlidesPptx(new Uint8Array(await file.arrayBuffer()));
      setPicked({ file, imported });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read PowerPoint file.");
    }
  };
  const loadSlides = async (file: File, count: number): Promise<void> => {
    setError(undefined);
    setStatus("Importing…");
    try {
      await onImportDeck?.(file);
      setStatus(`Imported ${String(count)} slides`);
    } catch (problem) {
      setStatus(undefined);
      setError(errorMessage(problem));
    }
  };
  return { picked, error, status, setStatus, handleFile, loadSlides };
}

export function PptxImportTab({
  library,
  onApplyTheme,
  onChangeLibrary,
  onImportDeck,
}: PptxImportTabProps): ReactNode {
  const { picked, error, status, setStatus, handleFile, loadSlides } = usePickedDeck(onImportDeck);
  const imported = picked?.imported;
  return (
    <div className="flex flex-col gap-2.5">
      <FileDropZone
        onPick={(file) => {
          void handleFile(file);
        }}
      />
      {error !== undefined ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-caption text-destructive">
          {error}
        </div>
      ) : null}
      {picked !== undefined && imported !== undefined ? (
        <ExtractedPreview
          imported={imported}
          status={status}
          onSaveBrand={() => {
            const { next, addedLayouts } = mergeImportedBrand(library, imported);
            onChangeLibrary(next);
            onApplyTheme(imported.theme);
            setStatus(`Applied the theme and ${String(addedLayouts)} layouts`);
          }}
          onLoadSlides={
            onImportDeck === undefined
              ? undefined
              : () => {
                  void loadSlides(picked.file, imported.summary.slideCount);
                }
          }
        />
      ) : null}
    </div>
  );
}
