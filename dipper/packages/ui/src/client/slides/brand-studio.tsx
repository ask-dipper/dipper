// Right-hand Brand & Layouts studio drawer: workspace brand themes + editable/custom company layout presets.
import { useState, type ReactNode } from "react";
import {
  CheckCircle2Icon,
  PaletteIcon,
  PlusIcon,
  RotateCcwIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import {
  captureSlideAsLayout,
  primaryFontFamily,
  resolveWorkspaceLayouts,
  themeColorOrDefault,
  validateWorkspaceTheme,
  type Slide,
  type SlideLayoutName,
  type SlideTheme,
  type WorkspaceSlideLibrary,
  type WorkspaceSlideTheme,
} from "@dipper/core/browser";
import { cssFontFamily } from "./use-slide-fonts.ts";
import { Problem } from "../states/problem.tsx";
import type { BrandChange } from "./brand-change.ts";
import { nextSlideItemId } from "./deck-ops.ts";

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
}

/** An id made from the name, or a numbered one when the name has nothing an id can hold. */
function idFromName(
  raw: string,
  prefix: string,
  saved: readonly { readonly id: string }[],
  reserved: readonly string[] = [],
): string {
  const cleaned = raw
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "_")
    .replaceAll(/^_+|_+$/g, "");
  if (cleaned === "") {
    return nextSlideItemId(
      prefix,
      saved.map(({ id }) => id),
    );
  }
  const usable = /^[a-z]/.test(cleaned) && !reserved.includes(cleaned);
  return (usable ? cleaned : `${prefix}${cleaned}`).slice(0, 40);
}

function ThemeSwatchCard({
  item,
  active,
  onSelect,
}: {
  readonly item: WorkspaceSlideTheme;
  readonly active: boolean;
  readonly onSelect: () => void;
}): ReactNode {
  const bg = item.theme.background ?? "var(--theme-card)";
  const surface = item.theme.surface ?? "var(--theme-sunken)";
  const accent = item.theme.accent ?? "var(--theme-accent)";
  const ink = item.theme.ink ?? "var(--theme-text)";
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`flex flex-col gap-1 rounded-md px-2.5 py-2 text-left transition-colors ${
        active ? "bg-muted text-foreground" : "bg-transparent hover:bg-muted/50"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-caption font-semibold text-foreground">{item.name}</span>
        <div className="flex items-center gap-1">
          {[bg, surface, ink, accent].map((color, idx) => (
            <span
              key={String(idx)}
              className="size-3.5 rounded-full border border-border"
              style={{ backgroundColor: color }}
            />
          ))}
        </div>
      </div>
      {item.description !== undefined ? (
        <span className="text-caption text-muted-foreground">{item.description}</span>
      ) : null}
    </button>
  );
}

const THEME_COLOR_FIELDS: readonly {
  readonly key: "background" | "surface" | "ink" | "accent";
  readonly label: string;
}[] = [
  { key: "background", label: "Canvas" },
  { key: "surface", label: "Surface" },
  { key: "ink", label: "Ink" },
  { key: "accent", label: "Accent" },
];

const FONT_CHOICES = [
  "Helvetica Neue",
  "Georgia",
  "Avenir Next",
  "Inter",
  "DM Sans",
  "Playfair Display",
  "Space Grotesk",
  "JetBrains Mono",
];

function CustomFontInput({
  label,
  onSelect,
}: {
  readonly label: string;
  readonly onSelect: (font: string) => void;
}): ReactNode {
  const [custom, setCustom] = useState("");
  const apply = (): void => {
    const trimmed = custom.trim();
    if (trimmed === "") {
      return;
    }
    onSelect(trimmed);
    setCustom("");
  };
  return (
    <div className="flex gap-1">
      <input
        type="text"
        value={custom}
        onChange={(e) => {
          setCustom(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            apply();
          }
        }}
        placeholder="Google Font name (e.g. Fraunces)"
        aria-label={`Custom ${label.toLowerCase()}`}
        maxLength={80}
        className="min-w-0 flex-1 rounded-control border border-border bg-card px-2 py-1 text-caption text-foreground placeholder:text-muted-foreground"
      />
      <button
        type="button"
        disabled={custom.trim() === ""}
        onClick={apply}
        className="rounded-control border border-border bg-muted px-2 py-1 text-caption font-medium text-foreground hover:bg-muted/80 disabled:opacity-40"
      >
        Use
      </button>
    </div>
  );
}

function FontRow({
  label,
  value,
  onChange,
}: {
  readonly label: string;
  readonly value: string | undefined;
  readonly onChange: (next: string | undefined) => void;
}): ReactNode {
  const choices =
    value !== undefined && !FONT_CHOICES.includes(value) ? [value, ...FONT_CHOICES] : FONT_CHOICES;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-caption text-fg-2">{label}</span>
      <div className="flex flex-wrap gap-1">
        {choices.map((font) => {
          return (
            <button
              key={font}
              type="button"
              onClick={() => {
                onChange(value === font ? undefined : font);
              }}
              style={{ fontFamily: cssFontFamily(font) }}
              className={`rounded-chip border px-1.5 py-0.5 text-caption ${value === font ? "border-ring bg-muted text-foreground" : "border-border bg-card text-fg-2 hover:text-foreground"}`}
            >
              {primaryFontFamily(font)}
            </button>
          );
        })}
      </div>
      <CustomFontInput label={label} onSelect={onChange} />
    </div>
  );
}

function withFont(
  theme: SlideTheme,
  key: "titleFont" | "bodyFont",
  font: string | undefined,
): SlideTheme {
  const { [key]: _removed, ...rest } = theme;
  return font === undefined ? rest : { ...rest, [key]: font };
}

function ThemeColorGrid({
  theme,
  onChange,
}: {
  readonly theme: SlideTheme;
  readonly onChange: (next: SlideTheme) => void;
}): ReactNode {
  return (
    <div className="grid grid-cols-2 gap-1.5">
      {THEME_COLOR_FIELDS.map((field) => (
        <label
          key={field.key}
          className="flex items-center justify-between gap-1.5 rounded-md bg-background px-2 py-1 text-caption text-fg-2"
        >
          <span>{field.label}</span>
          <input
            type="color"
            aria-label={field.label}
            value={themeColorOrDefault(theme, field.key)}
            onChange={(event) => {
              onChange({ ...theme, [field.key]: event.target.value });
            }}
            className="h-5 w-7 cursor-pointer border-0 bg-transparent p-0"
          />
        </label>
      ))}
    </div>
  );
}

function SaveThemeRow({
  disabled,
  onSave,
}: {
  readonly disabled: boolean;
  readonly onSave: (name: string) => void;
}): ReactNode {
  const [name, setName] = useState("");
  return (
    <div className="flex gap-1.5">
      <input
        type="text"
        value={name}
        onChange={(e) => {
          setName(e.target.value);
        }}
        placeholder="Save as company theme..."
        className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1 text-caption text-foreground outline-none focus:border-primary/50"
      />
      <button
        type="button"
        disabled={name.trim() === "" || disabled}
        onClick={() => {
          onSave(name.trim());
          setName("");
        }}
        className="rounded-md border border-border bg-muted px-2.5 py-1 text-caption font-medium text-foreground hover:bg-muted/80 disabled:opacity-40"
      >
        Save
      </button>
    </div>
  );
}

function ThemeEditorForm({
  theme,
  onChange,
  onSaveAsTheme,
}: {
  readonly theme: SlideTheme;
  readonly onChange: (next: SlideTheme) => void;
  readonly onSaveAsTheme: (name: string) => void;
}): ReactNode {
  const problems = validateWorkspaceTheme(theme);
  return (
    <div className="flex flex-col gap-2.5 border-t border-border/60 pt-3">
      <div className="flex items-center justify-between">
        <span className="text-caption font-semibold text-foreground">Customize active theme</span>
        {problems.length === 0 ? (
          <span
            className="inline-flex items-center gap-1 text-caption"
            style={{ color: "var(--theme-good)" }}
          >
            <CheckCircle2Icon className="size-3" />
            Contrast OK
          </span>
        ) : (
          <span className="text-caption text-destructive">Low contrast</span>
        )}
      </div>
      <ThemeColorGrid theme={theme} onChange={onChange} />
      <FontRow
        label="Title font"
        value={theme.titleFont}
        onChange={(font) => {
          onChange(withFont(theme, "titleFont", font));
        }}
      />
      <FontRow
        label="Body font"
        value={theme.bodyFont}
        onChange={(font) => {
          onChange(withFont(theme, "bodyFont", font));
        }}
      />
      <label className="flex items-center gap-2 text-caption text-fg-2">
        <input
          type="checkbox"
          checked={theme.showSlideNumbers === true}
          onChange={(e) => {
            onChange({ ...theme, showSlideNumbers: e.target.checked });
          }}
        />
        Show slide numbers
      </label>
      <SaveThemeRow disabled={problems.length > 0} onSave={onSaveAsTheme} />
    </div>
  );
}

const OVERRIDE_TARGETS = ["title", "executive_summary", "chart_takeaway"] as const;

function LayoutTargetChips({
  target,
  onSelect,
}: {
  readonly target: string;
  readonly onSelect: (next: string) => void;
}): ReactNode {
  return (
    <div className="flex flex-wrap gap-1">
      <button
        type="button"
        onClick={() => {
          onSelect("custom");
        }}
        className={`rounded-chip border px-2 py-0.5 text-caption ${target === "custom" ? "border-ring bg-muted text-foreground" : "border-border text-fg-2"}`}
      >
        New custom
      </button>
      {OVERRIDE_TARGETS.map((preset) => (
        <button
          key={preset}
          type="button"
          onClick={() => {
            onSelect(preset);
          }}
          className={`rounded-chip border px-2 py-0.5 text-caption ${target === preset ? "border-ring bg-muted text-foreground" : "border-border text-fg-2"}`}
        >
          Override {preset.replaceAll("_", " ")}
        </button>
      ))}
    </div>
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
      <LayoutTargetChips target={target} onSelect={setTarget} />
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

function LayoutsTab({
  library,
  activeSlide,
  onChangeLibrary,
  onAddSlideFromLayout,
}: {
  readonly library: WorkspaceSlideLibrary;
  readonly activeSlide: Slide | undefined;
  readonly onChangeLibrary: (change: BrandChange) => void;
  readonly onAddSlideFromLayout: (layoutId: string) => void;
}): ReactNode {
  const layouts = resolveWorkspaceLayouts(library);
  const saveLayout = (
    label: string,
    description: string,
    overrides: SlideLayoutName | undefined,
  ): void => {
    if (activeSlide !== undefined) {
      onChangeLibrary((now) => withLayout(now, activeSlide, { label, description, overrides }));
    }
  };
  const removeLayout = (id: string): void => {
    onChangeLibrary((now) => ({
      ...now,
      layouts: now.layouts.filter((item) => item.id !== id && item.overrides !== id),
    }));
  };
  return (
    <div className="flex flex-col gap-2.5">
      <SaveLayoutForm activeSlide={activeSlide} onSave={saveLayout} />
      <div className="flex flex-col gap-1.5">
        {layouts.map((item) => (
          <LayoutListRow
            key={item.id}
            item={item}
            onAdd={() => {
              onAddSlideFromLayout(item.id);
            }}
            onRemove={() => {
              removeLayout(item.id);
            }}
          />
        ))}
      </div>
    </div>
  );
}

function ThemesTab({
  library,
  currentTheme,
  onApplyTheme,
  onChangeLibrary,
}: {
  readonly library: WorkspaceSlideLibrary;
  readonly currentTheme: SlideTheme;
  readonly onApplyTheme: (theme: SlideTheme) => void;
  readonly onChangeLibrary: (change: BrandChange) => void;
}): ReactNode {
  return (
    <>
      {library.themes.map((item) => (
        <ThemeSwatchCard
          key={item.id}
          item={item}
          active={
            item.theme.background === currentTheme.background &&
            item.theme.accent === currentTheme.accent
          }
          onSelect={() => {
            onApplyTheme({ ...currentTheme, ...item.theme });
          }}
        />
      ))}
      <ThemeEditorForm
        theme={currentTheme}
        onChange={onApplyTheme}
        onSaveAsTheme={(name) => {
          onChangeLibrary((now) => {
            const id = idFromName(name, "theme_", now.themes);
            const saved: WorkspaceSlideTheme = {
              id,
              name,
              description: "Custom workspace brand theme",
              theme: currentTheme,
            };
            return { ...now, themes: [...now.themes.filter((t) => t.id !== id), saved] };
          });
        }}
      />
    </>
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
          />
        ) : (
          <LayoutsTab
            library={props.library}
            activeSlide={props.activeSlide}
            onChangeLibrary={props.onChangeLibrary}
            onAddSlideFromLayout={props.onAddSlideFromLayout}
          />
        )}
      </div>
    </aside>
  );
}
