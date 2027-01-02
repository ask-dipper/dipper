// The brand studio's themes: the company's, and the deck's own colors, fonts, logo and footer.
import {
  themeColorOrDefault,
  validateWorkspaceTheme,
  type SlideLogo,
  type SlideTheme,
  type WorkspaceSlideLibrary,
  type WorkspaceSlideTheme,
} from "@dipper/core/browser";
import { CheckCircle2Icon, PlusIcon, UploadIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { DropdownMenuItem } from "../../vendor/shadcn/dropdown-menu.tsx";
import { MENU_ITEM, MoreMenu } from "../components/more-menu.tsx";
import { errorMessage } from "../data/load.ts";
import { Problem } from "../states/problem.tsx";
import type { BrandChange, ChangeBrand } from "./brand-change.ts";
import {
  brandFileOf,
  FONT_FILES,
  LOGO_FILES,
  type AddBrandFile,
  type AddBrandFont,
  type NewBrandFile,
} from "./brand-files.ts";
import { idFromName } from "./brand-ids.ts";
import { FileButton } from "./file-button.tsx";
import { FontMenu } from "./font-menu.tsx";

/** The theme without the setting, or with it when there is a value. */
function withSetting<K extends keyof SlideTheme>(
  theme: SlideTheme,
  key: K,
  value: SlideTheme[K] | undefined,
): SlideTheme {
  const { [key]: _before, ...rest } = theme;
  return value === undefined ? rest : { ...rest, [key]: value };
}

/** The theme in place of the deck's, keeping the deck's footer where the theme has none. */
const appliedTo = (deck: SlideTheme, theme: SlideTheme): SlideTheme =>
  theme.footer === undefined ? withSetting(theme, "footer", deck.footer) : theme;

const SMALL_BUTTON =
  "inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-caption text-foreground hover:bg-muted";

/** Makes a company theme the one new decks start with, or Dipper's own look when undefined. */
const withDefault = (now: WorkspaceSlideLibrary, id: string | undefined): WorkspaceSlideLibrary => {
  const { defaultTheme: _before, ...rest } = now;
  return id === undefined ? rest : { ...rest, defaultTheme: id };
};

/** The library with the theme, in place of one with its id, whose layouts stay. */
function withTheme(
  now: WorkspaceSlideLibrary,
  theme: Pick<WorkspaceSlideTheme, "id" | "name" | "theme">,
): WorkspaceSlideLibrary {
  const before = now.themes.find(({ id }) => id === theme.id);
  const saved = { description: "Company theme", ...before, ...theme };
  return { ...now, themes: [...now.themes.filter((each) => each !== before), saved] };
}

/** How many layouts the theme holds, in words, or nothing when it has none. */
function layoutCount({ layouts = [] }: WorkspaceSlideTheme): string | undefined {
  if (layouts.length === 0) {
    return undefined;
  }
  return layouts.length === 1 ? "1 layout" : `${String(layouts.length)} layouts`;
}

function ThemeMenu({
  item,
  isDefault,
  current,
  onChangeLibrary,
}: {
  readonly item: WorkspaceSlideTheme;
  readonly isDefault: boolean;
  readonly current: SlideTheme;
  readonly onChangeLibrary: ChangeBrand;
}): ReactNode {
  const held = layoutCount(item);
  const choices: readonly (readonly [string, BrandChange])[] = [
    [
      isDefault ? "Stop using for new decks" : "Use for new decks",
      (now) => withDefault(now, isDefault ? undefined : item.id),
    ],
    [
      "Update to this deck's look",
      (now) => ({
        ...now,
        themes: now.themes.map((each) =>
          each.id === item.id ? { ...each, theme: current } : each,
        ),
      }),
    ],
    [
      held === undefined ? "Delete theme" : `Delete theme and its ${held}`,
      (now) => ({
        ...withDefault(now, now.defaultTheme === item.id ? undefined : now.defaultTheme),
        themes: now.themes.filter((each) => each.id !== item.id),
      }),
    ],
  ];
  return (
    <MoreMenu label={`Actions for ${item.name}`} className="size-6">
      {choices.map(([label, change]) => (
        <DropdownMenuItem
          key={label}
          className={MENU_ITEM}
          onSelect={() => {
            void onChangeLibrary(change);
          }}
        >
          {label}
        </DropdownMenuItem>
      ))}
    </MoreMenu>
  );
}

/** What the card says under the theme's name: what it is for, and how many layouts it holds. */
function aboutTheme(item: WorkspaceSlideTheme, isDefault: boolean): string {
  return [isDefault ? "New decks start with this" : item.description, layoutCount(item)]
    .filter((each) => each !== undefined && each !== "")
    .join(" · ");
}

/** What a theme's card shows of it, with the workspace's own colors where it sets none. */
const swatches = ({ background, surface, ink, accent, series }: SlideTheme): readonly string[] => [
  background ?? "var(--theme-card)",
  surface ?? "var(--theme-sunken)",
  ink ?? "var(--theme-text)",
  accent ?? "var(--theme-accent)",
  ...(series ?? []).slice(0, 3),
];

function ThemeCard({
  item,
  active,
  isDefault,
  menu,
  onSelect,
}: {
  readonly item: WorkspaceSlideTheme;
  readonly active: boolean;
  readonly isDefault: boolean;
  readonly menu: ReactNode;
  readonly onSelect: () => void;
}): ReactNode {
  return (
    <div
      className={`flex items-center gap-1 rounded-md pr-1 ${active ? "bg-muted" : "hover:bg-muted/50"}`}
    >
      <button
        type="button"
        aria-pressed={active}
        onClick={onSelect}
        className="flex min-w-0 flex-1 flex-col gap-1 px-2.5 py-2 text-left"
      >
        <span className="flex w-full items-center gap-1">
          <span className="min-w-0 flex-1 truncate text-caption font-semibold text-foreground">
            {item.name}
          </span>
          {swatches(item.theme).map((color, index) => (
            <span
              key={String(index)}
              className="size-3.5 shrink-0 rounded-full border border-border"
              style={{ backgroundColor: color }}
            />
          ))}
        </span>
        <span className="text-caption text-muted-foreground">{aboutTheme(item, isDefault)}</span>
      </button>
      {menu}
    </div>
  );
}

const HEX = /^#[0-9a-f]{6}$/iu;

/** A color to pick, or to type as its code. */
function ColorField({
  label,
  value,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (next: string) => void;
}): ReactNode {
  const [typed, setTyped] = useState<string>();
  const finish = (): void => {
    const code = typed === undefined || typed.startsWith("#") ? typed : `#${typed}`;
    if (code !== undefined && HEX.test(code)) {
      onChange(code.toLowerCase());
    }
    setTyped(undefined);
  };
  return (
    <div className="flex items-center gap-1.5 text-caption text-fg-2">
      <input
        type="color"
        aria-label={label}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className="h-5 w-7 shrink-0 cursor-pointer border-0 bg-transparent p-0"
      />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <input
        aria-label={`${label} code`}
        value={typed ?? value}
        onChange={(event) => {
          setTyped(event.target.value.trim());
        }}
        onBlur={finish}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            finish();
          }
        }}
        className="w-20 rounded-md border border-border bg-background px-1.5 py-0.5 font-mono text-caption text-foreground"
      />
    </div>
  );
}

const COLOR_FIELDS = [
  { key: "background", label: "Background" },
  { key: "surface", label: "Cards" },
  { key: "ink", label: "Text" },
  { key: "muted", label: "Quiet text" },
  { key: "accent", label: "Accent" },
  { key: "good", label: "Good" },
  { key: "bad", label: "Bad" },
] as const;

interface EditorProps {
  readonly theme: SlideTheme;
  readonly onChange: (next: SlideTheme) => void;
}

function ChartColors({ theme, onChange }: EditorProps): ReactNode {
  const series = theme.series ?? [];
  const save = (next: readonly string[]): void => {
    onChange(withSetting(theme, "series", next.length === 0 ? undefined : [...next]));
  };
  return (
    <div className="flex flex-col gap-1">
      {series.map((color, index) => (
        <div key={String(index)} className="flex items-center gap-1">
          <div className="min-w-0 flex-1">
            <ColorField
              label={`Chart color ${String(index + 1)}`}
              value={color}
              onChange={(next) => {
                save(series.with(index, next));
              }}
            />
          </div>
          <button
            type="button"
            aria-label={`Remove chart color ${String(index + 1)}`}
            onClick={() => {
              save(series.toSpliced(index, 1));
            }}
            className="rounded-md p-1 text-fg-2 hover:bg-muted"
          >
            <XIcon className="size-3" />
          </button>
        </div>
      ))}
      {series.length < 8 ? (
        <button
          type="button"
          onClick={() => {
            save([...series, themeColorOrDefault(theme, "accent")]);
          }}
          className="inline-flex items-center gap-1 self-start rounded-md py-1 text-caption text-fg-2 hover:text-foreground"
        >
          <PlusIcon className="size-3" />
          Add chart color
        </button>
      ) : null}
    </div>
  );
}

const CORNERS = [
  ["top_left", "Top left"],
  ["top_right", "Top right"],
  ["bottom_left", "Bottom left"],
  ["bottom_right", "Bottom right"],
] as const;

const SIZES = [
  ["small", "Small"],
  ["medium", "Medium"],
  ["large", "Large"],
] as const;

/** A few choices side by side, with the one made marked. */
function Choices<T extends string>({
  choices,
  value,
  onPick,
}: {
  readonly choices: readonly (readonly [T, string])[];
  readonly value: T;
  readonly onPick: (next: T) => void;
}): ReactNode {
  return (
    <div className="flex flex-wrap gap-1">
      {choices.map(([each, label]) => (
        <button
          key={each}
          type="button"
          aria-pressed={each === value}
          onClick={() => {
            onPick(each);
          }}
          className={`rounded-chip border px-1.5 py-0.5 text-caption ${each === value ? "border-ring bg-muted text-foreground" : "border-border bg-card text-fg-2 hover:text-foreground"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function LogoSettings({
  theme,
  onChange,
  onUpload,
}: EditorProps & { readonly onUpload: ((file: File) => void) | undefined }): ReactNode {
  const { logo } = theme;
  const change = (next: Partial<SlideLogo>): void => {
    if (logo !== undefined) {
      onChange({ ...theme, logo: { ...logo, ...next } });
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex gap-1.5">
        {onUpload === undefined ? null : (
          <FileButton
            accept={LOGO_FILES}
            label="Choose a logo"
            onPick={onUpload}
            className={SMALL_BUTTON}
          >
            <UploadIcon className="size-3" />
            {logo === undefined ? "Add logo" : "Replace logo"}
          </FileButton>
        )}
        {logo === undefined ? null : (
          <button
            type="button"
            onClick={() => {
              onChange(withSetting(theme, "logo", undefined));
            }}
            className={SMALL_BUTTON}
          >
            Remove logo
          </button>
        )}
      </div>
      {logo === undefined ? null : (
        <>
          <Choices
            choices={CORNERS}
            value={logo.corner}
            onPick={(corner) => {
              change({ corner });
            }}
          />
          <Choices
            choices={SIZES}
            value={logo.size}
            onPick={(size) => {
              change({ size });
            }}
          />
        </>
      )}
    </div>
  );
}

const FOOTER_SIZES = { least: 10, most: 32, usual: 12.5 } as const;

/** The size and color of the footer and the slide numbers, which follow Dipper's until set. */
function FooterLook({ theme, onChange }: EditorProps): ReactNode {
  const { footerSize, footerColor } = theme;
  const [typed, setTyped] = useState<string>();
  const finish = (): void => {
    if (typed !== undefined) {
      const size = Number(typed);
      if (typed.trim() === "") {
        onChange(withSetting(theme, "footerSize", undefined));
      } else if (size >= FOOTER_SIZES.least && size <= FOOTER_SIZES.most) {
        onChange({ ...theme, footerSize: size });
      }
      setTyped(undefined);
    }
  };
  return (
    <>
      <label className="flex items-center justify-between gap-2 text-caption text-fg-2">
        Footer size
        <input
          type="number"
          min={FOOTER_SIZES.least}
          max={FOOTER_SIZES.most}
          placeholder={String(FOOTER_SIZES.usual)}
          value={typed ?? (footerSize === undefined ? "" : String(footerSize))}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
          onBlur={finish}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              finish();
            }
          }}
          className="w-20 rounded-md border border-border bg-background px-1.5 py-0.5 text-caption text-foreground"
        />
      </label>
      <ColorField
        label="Footer color"
        value={footerColor ?? themeColorOrDefault(theme, "muted")}
        onChange={(color) => {
          onChange({ ...theme, footerColor: color });
        }}
      />
      {footerColor === undefined ? null : (
        <button
          type="button"
          onClick={() => {
            onChange(withSetting(theme, "footerColor", undefined));
          }}
          className={`${SMALL_BUTTON} self-start`}
        >
          Use the quiet text color
        </button>
      )}
    </>
  );
}

function FooterSettings({ theme, onChange }: EditorProps): ReactNode {
  const [typed, setTyped] = useState<string>();
  const finish = (): void => {
    if (typed !== undefined) {
      onChange(withSetting(theme, "footer", typed.trim() === "" ? undefined : typed.trim()));
      setTyped(undefined);
    }
  };
  return (
    <>
      <input
        aria-label="Footer text"
        placeholder="Footer text, such as Acme · Confidential"
        maxLength={140}
        value={typed ?? theme.footer ?? ""}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
        onBlur={finish}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            finish();
          }
        }}
        className="rounded-md border border-border bg-background px-2 py-1 text-caption text-foreground"
      />
      <label className="flex items-center gap-2 text-caption text-fg-2">
        <input
          type="checkbox"
          checked={theme.showSlideNumbers === true}
          onChange={(event) => {
            onChange({ ...theme, showSlideNumbers: event.target.checked });
          }}
        />
        Show slide numbers
      </label>
      <FooterLook theme={theme} onChange={onChange} />
    </>
  );
}

const FONT_FIELDS = [
  { key: "titleFont", label: "Title font" },
  { key: "bodyFont", label: "Body font" },
] as const;

function FontSettings({
  theme,
  onChange,
  onUpload,
}: EditorProps & { readonly onUpload: ((file: File) => void) | undefined }): ReactNode {
  return (
    <>
      {FONT_FIELDS.map(({ key, label }) => (
        <div key={key} className="flex items-center justify-between text-caption text-fg-2">
          {label}
          <FontMenu
            value={theme[key]}
            label={label}
            unset="Dipper's font"
            onPick={(font) => {
              onChange(withSetting(theme, key, font));
            }}
          />
        </div>
      ))}
      {onUpload === undefined ? null : (
        <FileButton
          accept={FONT_FILES}
          label="Choose a font file"
          onPick={onUpload}
          className={`${SMALL_BUTTON} self-start`}
        >
          <UploadIcon className="size-3" />
          Add company font
        </FileButton>
      )}
    </>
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
        onChange={(event) => {
          setName(event.target.value);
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

function Group({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <section aria-label={title} className="flex flex-col gap-1.5 border-t border-border/60 pt-2.5">
      <h3 className="text-caption font-semibold text-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Contrast({ problems }: { readonly problems: readonly string[] }): ReactNode {
  return problems.length === 0 ? (
    <span
      className="inline-flex items-center gap-1 text-caption"
      style={{ color: "var(--theme-good)" }}
    >
      <CheckCircle2Icon className="size-3" />
      Contrast OK
    </span>
  ) : (
    <Problem text={problems.join(" ")} className="text-caption text-destructive" />
  );
}

/** Sends each file picked to the server, and says why one couldn't be kept. */
function useUploads() {
  const [problem, setProblem] = useState<string>();
  const upload = (keep: (file: NewBrandFile) => Promise<void>) => (file: File) => {
    setProblem(undefined);
    void brandFileOf(file)
      .then(keep)
      .catch((error: unknown) => {
        setProblem(errorMessage(error));
      });
  };
  return { problem, upload };
}

interface ThemesTabProps {
  readonly library: WorkspaceSlideLibrary;
  readonly currentTheme: SlideTheme;
  /** The company theme the deck records. */
  readonly themeId: string | undefined;
  readonly onApplyTheme: (theme: SlideTheme, themeId?: string) => void;
  readonly onUseTheme: (themeId: string) => void;
  readonly onChangeLibrary: ChangeBrand;
  readonly onAddFile: AddBrandFile | undefined;
  readonly onAddFont: AddBrandFont | undefined;
}

function DeckLook({
  currentTheme: theme,
  onApplyTheme: onChange,
  onAddFile,
  onAddFont,
}: ThemesTabProps): ReactNode {
  const { problem, upload } = useUploads();
  return (
    <>
      <Group title="This deck's colors">
        {COLOR_FIELDS.map(({ key, label }) => (
          <ColorField
            key={key}
            label={label}
            value={themeColorOrDefault(theme, key)}
            onChange={(color) => {
              onChange({ ...theme, [key]: color });
            }}
          />
        ))}
        <ChartColors theme={theme} onChange={onChange} />
        <Contrast problems={validateWorkspaceTheme(theme)} />
      </Group>
      <Problem text={problem} className="text-caption text-destructive" />
      <Group title="Fonts">
        <FontSettings
          theme={theme}
          onChange={onChange}
          onUpload={onAddFont === undefined ? undefined : upload(onAddFont)}
        />
      </Group>
      <Group title="Logo">
        <LogoSettings
          theme={theme}
          onChange={onChange}
          onUpload={
            onAddFile === undefined
              ? undefined
              : upload(async (file) => {
                  const { id } = await onAddFile(file);
                  onChange({
                    ...theme,
                    logo: { corner: "top_right", size: "medium", ...theme.logo, asset: id },
                  });
                })
          }
        />
      </Group>
      <Group title="Footer">
        <FooterSettings theme={theme} onChange={onChange} />
      </Group>
    </>
  );
}

export function ThemesTab(props: ThemesTabProps): ReactNode {
  const { library, currentTheme, themeId, onApplyTheme, onUseTheme, onChangeLibrary } = props;
  return (
    <>
      {library.themes.map((item) => {
        const isDefault = library.defaultTheme === item.id;
        return (
          <ThemeCard
            key={item.id}
            item={item}
            active={item.id === themeId}
            isDefault={isDefault}
            menu={
              <ThemeMenu
                item={item}
                isDefault={isDefault}
                current={currentTheme}
                onChangeLibrary={onChangeLibrary}
              />
            }
            onSelect={() => {
              onApplyTheme(appliedTo(currentTheme, item.theme), item.id);
            }}
          />
        );
      })}
      <DeckLook {...props} />
      <SaveThemeRow
        disabled={validateWorkspaceTheme(currentTheme).length > 0}
        onSave={(name) => {
          const id = idFromName(name, "theme_");
          void onChangeLibrary((now) => withTheme(now, { id, name, theme: currentTheme })).then(
            (saved) => {
              if (saved !== undefined) {
                onUseTheme(id);
              }
            },
          );
        }}
      />
    </>
  );
}
