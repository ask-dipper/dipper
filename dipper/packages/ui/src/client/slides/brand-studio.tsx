// Right-hand Brand & Layouts studio drawer: the company's themes and the layouts a deck can use.
import { useState, type ReactNode } from "react";
import { PaletteIcon, XIcon } from "lucide-react";
import type { ResolvedSlideLayout, Slides, SlideTheme } from "@dipper/core/browser";
import { Problem } from "../states/problem.tsx";
import type { ChangeBrand } from "./brand-change.ts";
import type { AddBrandFile, AddBrandFont } from "./brand-files.ts";
import { LayoutsTab } from "./brand-layouts.tsx";
import { ThemesTab } from "./brand-themes.tsx";
import type { PreviewSetting } from "./layout-previews.tsx";

interface BrandStudioPanelProps {
  /** Why the last change wasn't saved, such as that only admins may make one. */
  readonly problem?: string | undefined;
  readonly deck: Slides;
  readonly activeSlideId: string | undefined;
  /** The company's library, and what its layouts are drawn with. */
  readonly previews: PreviewSetting;
  readonly initialTab?: "themes" | "layouts" | undefined;
  /** Changes the deck's look, and with an id, the company theme it uses. */
  readonly onApplyTheme: (theme: SlideTheme, themeId?: string) => void;
  /** Records that the deck uses the theme just made of its look. */
  readonly onUseTheme: (themeId: string) => void;
  readonly onChangeLibrary: ChangeBrand;
  readonly onAddSlide: (layout: ResolvedSlideLayout) => void;
  readonly onClose: () => void;
  readonly onAddFile?: AddBrandFile | undefined;
  readonly onAddFont?: AddBrandFont | undefined;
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
  const { deck, previews } = props;
  const { library } = previews;
  const currentTheme = deck.theme ?? { showSlideNumbers: true };

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-border bg-card">
      <BrandStudioHeader onClose={props.onClose} />
      <div className="flex gap-1 border-b border-border px-3 py-2">
        {STUDIO_TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={tab === item.id}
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
            library={library}
            currentTheme={currentTheme}
            themeId={deck.themeId}
            onApplyTheme={props.onApplyTheme}
            onUseTheme={props.onUseTheme}
            onChangeLibrary={props.onChangeLibrary}
            onAddFile={props.onAddFile}
            onAddFont={props.onAddFont}
          />
        ) : (
          <LayoutsTab
            library={library}
            themeId={deck.themeId}
            slides={deck.slides}
            activeSlideId={props.activeSlideId}
            images={previews.context.images}
            previews={previews}
            onChangeLibrary={props.onChangeLibrary}
            onAddSlide={props.onAddSlide}
            onAddFile={props.onAddFile}
          />
        )}
      </div>
    </aside>
  );
}
