// Right-hand Brand & Layouts studio drawer: workspace brand themes + editable/custom company layout presets.
import { useState, type ReactNode } from "react";
import { PaletteIcon, PlusIcon, RotateCcwIcon, Trash2Icon, XIcon } from "lucide-react";
import {
  captureSlideAsLayout,
  isBrandFile,
  resolveWorkspaceLayouts,
  type Slide,
  type SlideLayoutName,
  type SlideTheme,
  type WorkspaceSlideLibrary,
} from "@dipper/core/browser";
import { errorMessage } from "../data/load.ts";
import { Choice } from "../inputs/fields.tsx";
import { Problem } from "../states/problem.tsx";
import type { BrandChange } from "./brand-change.ts";
import type { AddBrandFile, AddBrandFont } from "./brand-files.ts";
import { idFromName } from "./brand-ids.ts";
import { ThemesTab } from "./brand-themes.tsx";
import type { SlideImages } from "./slide-images.ts";

interface BrandStudioPanelProps {
  readonly library: WorkspaceSlideLibrary;
  /** Why the last change wasn't saved, such as that only admins may make one. */
  readonly problem?: string | undefined;
  readonly activeTheme: SlideTheme | undefined;
  readonly activeSlide: Slide | undefined;
  readonly initialTab?: "themes" | "layouts" | undefined;
  readonly onApplyTheme: (theme: SlideTheme) => void;
  readonly onChangeLibrary: (change: BrandChange) => void;
  readonly onAddSlideFromLayout: (layoutId: string) => void;
  readonly onClose: () => void;
  /** The deck's pictures, which a layout saved from one of its slides takes with it. */
  readonly images: SlideImages;
  readonly onAddFile?: AddBrandFile | undefined;
  readonly onAddFont?: AddBrandFont | undefined;
}

/** Which layout the slide becomes: a new one, or the company's own of one of Dipper's. */
function LayoutTarget({
  target,
  onSelect,
}: {
  readonly target: string;
  readonly onSelect: (next: string) => void;
}): ReactNode {
  return (
    <Choice
      label="Save as"
      value={target}
      onChange={onSelect}
      options={[
        { value: "custom", label: "A new layout" },
        ...resolveWorkspaceLayouts().map(({ id, label }) => ({
          value: id,
          label: `In place of ${label}`,
        })),
      ]}
    />
  );
}

function SaveLayoutForm({
  activeSlide,
  onSave,
}: {
  readonly activeSlide: Slide | undefined;
  readonly onSave: (
    label: string,
    description: string,
    overrides: SlideLayoutName | undefined,
  ) => void;
}): ReactNode {
  const [label, setLabel] = useState("");
  const [target, setTarget] = useState<string>("custom");
  if (activeSlide === undefined) {
    return null;
  }
  const builtIn = resolveWorkspaceLayouts().find(({ id }) => id === target)?.builtIn;
  return (
    <div className="flex flex-col gap-2 rounded-card border border-border bg-background p-3">
      <span className="text-caption font-semibold text-foreground">
        Save slide “{activeSlide.title ?? activeSlide.id}” as layout
      </span>
      <input
        type="text"
        value={label}
        onChange={(e) => {
          setLabel(e.target.value);
        }}
        placeholder="Layout name (e.g. Quarterly Scorecard)"
        className="rounded-control border border-border bg-card px-2 py-1 text-caption text-foreground outline-none focus:border-ring"
      />
      <LayoutTarget target={target} onSelect={setTarget} />
      <button
        type="button"
        disabled={label.trim() === ""}
        onClick={() => {
          onSave(label.trim(), `Saved from ${activeSlide.title ?? activeSlide.id}`, builtIn);
          setLabel("");
        }}
        className="inline-flex items-center justify-center gap-1 rounded-control bg-primary px-2.5 py-1 text-caption font-medium text-primary-foreground disabled:opacity-40"
      >
        <PlusIcon className="size-3" />
        Save company layout
      </button>
    </div>
  );
}

function LayoutListRow({
  item,
  onAdd,
  onRemove,
}: {
  readonly item: ReturnType<typeof resolveWorkspaceLayouts>[number];
  readonly onAdd: () => void;
  readonly onRemove: () => void;
}): ReactNode {
  return (
    <div className="flex items-center justify-between gap-2 rounded-card border border-border bg-background px-2.5 py-2">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-caption font-semibold text-foreground">{item.label}</span>
          {item.customized ? (
            <span className="rounded-chip bg-muted px-1.5 text-caption text-fg-2">Customized</span>
          ) : null}
          {item.custom ? (
            <span className="rounded-chip bg-primary/10 px-1.5 text-caption text-foreground">
              Company
            </span>
          ) : null}
        </div>
        <div className="truncate text-caption text-muted-foreground">{item.description}</div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          aria-label={`Add ${item.label}`}
          onClick={onAdd}
          className="rounded-md p-1 hover:bg-muted"
        >
          <PlusIcon className="size-3.5" />
        </button>
        {item.customized ? (
          <button
            type="button"
            aria-label={`Reset ${item.label}`}
            onClick={onRemove}
            className="rounded-md p-1 text-fg-2 hover:bg-muted"
          >
            <RotateCcwIcon className="size-3.5" />
          </button>
        ) : item.custom ? (
          <button
            type="button"
            aria-label={`Delete ${item.label}`}
            onClick={onRemove}
            className="rounded-md p-1 text-destructive hover:bg-muted"
          >
            <Trash2Icon className="size-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** The library with the slide saved as a layout, in place of one with its id or override. */
function withLayout(
  now: WorkspaceSlideLibrary,
  slide: Slide,
  named: {
    readonly label: string;
    readonly description: string;
    readonly overrides: SlideLayoutName | undefined;
  },
): WorkspaceSlideLibrary {
  const { label, overrides } = named;
  const builtIn = resolveWorkspaceLayouts().map(({ id }) => id);
  const id = overrides ?? idFromName(label, "layout_", now.layouts, builtIn);
  const others = now.layouts.filter(
    (item) => item.id !== id && (overrides === undefined || item.overrides !== overrides),
  );
  return { ...now, layouts: [...others, captureSlideAsLayout(slide, { id, ...named })] };
}

const withoutLayout = (now: WorkspaceSlideLibrary, id: string): WorkspaceSlideLibrary => ({
  ...now,
  layouts: now.layouts.filter((item) => item.id !== id && item.overrides !== id),
});

/** The slide with its pictures copied to the brand, so a layout made of it shows them anywhere. */
async function withCompanyPictures(
  slide: Slide,
  images: SlideImages,
  add: AddBrandFile | undefined,
): Promise<Slide> {
  const elements = await Promise.all(
    slide.elements.map(async (each) => {
      if (each.kind !== "image" || each.asset === undefined || isBrandFile(each.asset)) {
        return each;
      }
      const picture = images.get(each.asset);
      return picture === undefined || add === undefined
        ? each
        : { ...each, asset: (await add({ name: picture.name, dataUrl: picture.dataUrl })).id };
    }),
  );
  return { ...slide, elements };
}

function LayoutsTab({
  library,
  activeSlide,
  onChangeLibrary,
  onAddSlideFromLayout,
  images,
  onAddFile,
}: {
  readonly library: WorkspaceSlideLibrary;
  readonly activeSlide: Slide | undefined;
  readonly onChangeLibrary: (change: BrandChange) => void;
  readonly onAddSlideFromLayout: (layoutId: string) => void;
  readonly images: SlideImages;
  readonly onAddFile: AddBrandFile | undefined;
}): ReactNode {
  const [problem, setProblem] = useState<string>();
  const layouts = resolveWorkspaceLayouts(library);
  const saveLayout = (
    label: string,
    description: string,
    overrides: SlideLayoutName | undefined,
  ): void => {
    if (activeSlide === undefined) {
      return;
    }
    setProblem(undefined);
    void withCompanyPictures(activeSlide, images, onAddFile)
      .then((slide) => {
        onChangeLibrary((now) => withLayout(now, slide, { label, description, overrides }));
      })
      .catch((error: unknown) => {
        setProblem(errorMessage(error));
      });
  };
  return (
    <div className="flex flex-col gap-2.5">
      <SaveLayoutForm activeSlide={activeSlide} onSave={saveLayout} />
      <Problem text={problem} className="text-caption text-destructive" />
      <div className="flex flex-col gap-1.5">
        {layouts.map((item) => (
          <LayoutListRow
            key={item.id}
            item={item}
            onAdd={() => {
              onAddSlideFromLayout(item.id);
            }}
            onRemove={() => {
              onChangeLibrary((now) => withoutLayout(now, item.id));
            }}
          />
        ))}
      </div>
    </div>
  );
}

const STUDIO_TABS = [
  { id: "themes", label: "Themes" },
  { id: "layouts", label: "Layouts" },
] as const;

function BrandStudioHeader({ onClose }: { readonly onClose: () => void }): ReactNode {
  return (
    <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-label font-semibold text-foreground">
        <PaletteIcon className="size-4" />
        Brand &amp; Layouts
      </div>
      <button
        type="button"
        aria-label="Close brand studio"
        onClick={onClose}
        className="rounded-md p-1 hover:bg-muted"
      >
        <XIcon className="size-4" />
      </button>
    </div>
  );
}

export function BrandStudioPanel(props: BrandStudioPanelProps): ReactNode {
  const [tab, setTab] = useState<"themes" | "layouts">(props.initialTab ?? "themes");
  const currentTheme = props.activeTheme ?? { showSlideNumbers: true };

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-border bg-card">
      <BrandStudioHeader onClose={props.onClose} />
      <div className="flex gap-1 border-b border-border px-3 py-2">
        {STUDIO_TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setTab(item.id);
            }}
            className={`rounded-md px-2.5 py-1 text-caption font-medium transition-colors ${tab === item.id ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"}`}
          >
            {item.label}
          </button>
        ))}
      </div>
      <Problem text={props.problem} className="px-3 pt-2 text-caption text-destructive" />
      <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto p-3">
        {tab === "themes" ? (
          <ThemesTab
            library={props.library}
            currentTheme={currentTheme}
            onApplyTheme={props.onApplyTheme}
            onChangeLibrary={props.onChangeLibrary}
            onAddFile={props.onAddFile}
            onAddFont={props.onAddFont}
          />
        ) : (
          <LayoutsTab
            library={props.library}
            activeSlide={props.activeSlide}
            onChangeLibrary={props.onChangeLibrary}
            onAddSlideFromLayout={props.onAddSlideFromLayout}
            images={props.images}
            onAddFile={props.onAddFile}
          />
        )}
      </div>
    </aside>
  );
}
