// The brand studio's layouts: saves slides of the deck as layouts of a theme or of the company's,
// and lists what the deck can use (concept/slides.md#layouts-presets-and-brand-styling).
import {
  addLayouts,
  captureSlideAsLayout,
  freeLayoutId,
  isBrandFile,
  moveLayouts,
  removeLayout,
  SLIDE_LAYOUTS,
  type ResolvedSlideLayout,
  type Slide,
  type SlideElement,
  type WorkspaceSlideLayout,
  type WorkspaceSlideLibrary,
} from "@dipper/core/browser";
import { PlusIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { DropdownMenuItem } from "../../vendor/shadcn/dropdown-menu.tsx";
import { MENU_ITEM, MoreMenu } from "../components/more-menu.tsx";
import { errorMessage } from "../data/load.ts";
import { Choice } from "../inputs/fields.tsx";
import { Problem } from "../states/problem.tsx";
import type { ChangeBrand } from "./brand-change.ts";
import type { AddBrandFile } from "./brand-files.ts";
import { idFromName } from "./brand-ids.ts";
import { LayoutGroups, type PreviewSetting } from "./layout-previews.tsx";
import type { SlideImages } from "./slide-images.ts";

const NEW_LAYOUT = "new";
/** The place for layouts every deck can use, which no theme's id can be. */
const EVERY_DECK = "";

/** What the person set for a slide in the list. Each starts from the slide itself. */
interface SlideChoice {
  readonly picked?: boolean;
  readonly name?: string;
  readonly target?: string;
}

interface SlideToSave {
  readonly slide: Slide;
  readonly name: string;
  readonly overrides: WorkspaceSlideLayout["overrides"];
}

const BUILT_INS = SLIDE_LAYOUTS.map(({ name }): string => name);

/** Copies each picture of the deck to the brand, once, so the layouts show it in any deck. */
function companyPictures(images: SlideImages, add: AddBrandFile | undefined) {
  const kept = new Map<string, Promise<string>>();
  return async (element: SlideElement): Promise<SlideElement> => {
    if (element.kind !== "image" || element.asset === undefined || isBrandFile(element.asset)) {
      return element;
    }
    const picture = images.get(element.asset);
    if (picture === undefined || add === undefined) {
      return element;
    }
    const { name, dataUrl } = picture;
    const copy = kept.get(element.asset) ?? add({ name, dataUrl }).then(({ id }) => id);
    kept.set(element.asset, copy);
    return { ...element, asset: await copy };
  };
}

/** The slides as layouts, each with an id of its own among them. */
async function layoutsOf(
  saves: readonly SlideToSave[],
  keep: (element: SlideElement) => Promise<SlideElement>,
): Promise<WorkspaceSlideLayout[]> {
  const ids: string[] = [];
  const layouts = saves.map(({ slide, name, overrides }) => {
    const id = freeLayoutId(overrides ?? idFromName(name, "layout_", BUILT_INS), ids);
    ids.push(id);
    const description = `Saved from ${slide.title ?? slide.id}`.slice(0, 200);
    return captureSlideAsLayout(slide, { id, label: name, description, overrides });
  });
  return Promise.all(
    layouts.map(async (layout) => ({
      ...layout,
      elements: await Promise.all(layout.elements.map(keep)),
    })),
  );
}

function SlideRow({
  number,
  name,
  choice,
  picked,
  onChange,
}: {
  readonly number: number;
  /** The name the layout starts with. */
  readonly name: string;
  readonly choice: SlideChoice;
  readonly picked: boolean;
  readonly onChange: (next: SlideChoice) => void;
}): ReactNode {
  return (
    <li className="flex flex-col gap-1.5">
      <label className="flex items-start gap-2 text-caption text-foreground">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={picked}
          onChange={(event) => {
            onChange({ ...choice, picked: event.target.checked });
          }}
        />
        <span className="min-w-0 break-words">
          {String(number)}. {name}
        </span>
      </label>
      {picked ? (
        <div className="flex flex-col gap-1.5 pl-5">
          <input
            type="text"
            aria-label={`Name for slide ${String(number)}`}
            value={choice.name ?? name}
            maxLength={80}
            onChange={(event) => {
              onChange({ ...choice, name: event.target.value });
            }}
            className="rounded-control border border-border bg-card px-2 py-1 text-caption text-foreground outline-none focus:border-ring"
          />
          <Choice
            label={`Use slide ${String(number)} as`}
            value={choice.target ?? NEW_LAYOUT}
            onChange={(target) => {
              onChange({ ...choice, target });
            }}
            options={[
              { value: NEW_LAYOUT, label: "A new layout" },
              ...SLIDE_LAYOUTS.map((each) => ({
                value: each.name,
                label: `In place of ${each.label}`,
              })),
            ]}
          />
        </div>
      ) : null}
    </li>
  );
}

interface SaveLayoutsProps {
  readonly library: WorkspaceSlideLibrary;
  readonly themeId: string | undefined;
  readonly slides: readonly Slide[];
  readonly activeSlideId: string | undefined;
  readonly images: SlideImages;
  readonly onAddFile: AddBrandFile | undefined;
  readonly onChangeLibrary: ChangeBrand;
}

/** Saves the slides picked, and what the person is told of it. */
function useSaveLayouts({ images, onAddFile, onChangeLibrary }: SaveLayoutsProps) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ readonly done?: string; readonly problem?: string }>({});
  const save = async (
    saves: readonly SlideToSave[],
    theme: { readonly id: string; readonly name: string } | undefined,
  ): Promise<boolean> => {
    setBusy(true);
    setSaid({});
    try {
      const layouts = await layoutsOf(saves, companyPictures(images, onAddFile));
      const saved = await onChangeLibrary((now) => addLayouts(now, layouts, theme?.id));
      if (saved === undefined) {
        // The panel says why, as it does for any change to the brand.
        return false;
      }
      if (theme !== undefined && saved.themes.every(({ id }) => id !== theme.id)) {
        setSaid({ problem: `${theme.name} was deleted, so the layouts weren't saved.` });
        return false;
      }
      const count = layouts.length === 1 ? "1 layout" : `${String(layouts.length)} layouts`;
      setSaid({
        done: `Saved ${count} ${theme === undefined ? "for every deck" : `to ${theme.name}`}.`,
      });
      return true;
    } catch (error) {
      setSaid({ problem: errorMessage(error) });
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, said, save };
}

/** Which slides the person picked, and the layout each becomes. */
function useSlideChoices({ slides, activeSlideId }: SaveLayoutsProps) {
  const [choices, setChoices] = useState<ReadonlyMap<string, SlideChoice>>(new Map());
  const rows = slides.map((slide, index) => {
    const choice = choices.get(slide.id) ?? {};
    return {
      slide,
      choice,
      number: index + 1,
      name: (slide.title ?? `Slide ${String(index + 1)}`).slice(0, 80),
      // Until the person picks, the slide they are on is the one to save.
      picked: choice.picked ?? slide.id === activeSlideId,
    };
  });
  const saves = rows
    .filter(({ picked }) => picked)
    .map(({ slide, name, choice }): SlideToSave => ({
      slide,
      name: (choice.name ?? name).trim(),
      overrides: SLIDE_LAYOUTS.find((each) => each.name === choice.target)?.name,
    }));
  return {
    rows,
    saves,
    choose: (id: string, choice: SlideChoice) => {
      setChoices((now) => new Map(now).set(id, choice));
    },
    pickAll: (picked: boolean) => {
      setChoices(new Map(rows.map(({ slide, choice }) => [slide.id, { ...choice, picked }])));
    },
    clear: () => {
      setChoices(new Map());
    },
  };
}

function SlidePicker({
  rows,
  saves,
  choose,
  pickAll,
}: ReturnType<typeof useSlideChoices>): ReactNode {
  return (
    <>
      <label className="flex items-center gap-2 text-caption text-fg-2">
        <input
          type="checkbox"
          checked={saves.length === rows.length}
          onChange={(event) => {
            pickAll(event.target.checked);
          }}
        />
        All slides
      </label>
      <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto border-y border-border/60 py-2">
        {rows.map(({ slide, ...row }) => (
          <SlideRow
            key={slide.id}
            {...row}
            onChange={(next) => {
              choose(slide.id, next);
            }}
          />
        ))}
      </ul>
    </>
  );
}

function SaveLayoutsForm(props: SaveLayoutsProps): ReactNode {
  const { library, themeId } = props;
  const [place, setPlace] = useState<string>();
  const picker = useSlideChoices(props);
  const { busy, said, save } = useSaveLayouts(props);
  const theme = library.themes.find(({ id }) => id === (place ?? themeId));
  const { saves } = picker;
  return (
    <section
      aria-label="Save slides as layouts"
      className="flex flex-col gap-2.5 rounded-card border border-border bg-background p-3"
    >
      <h3 className="text-caption font-semibold text-foreground">Save slides as layouts</h3>
      <SlidePicker {...picker} />
      <div className="flex flex-col gap-1">
        <span aria-hidden="true" className="text-caption text-fg-2">
          Save to
        </span>
        <Choice
          label="Save to"
          value={theme?.id ?? EVERY_DECK}
          onChange={setPlace}
          options={[
            ...library.themes.map(({ id, name }) => ({ value: id, label: name })),
            { value: EVERY_DECK, label: "Every deck" },
          ]}
        />
      </div>
      <button
        type="button"
        disabled={busy || saves.length === 0 || saves.some(({ name }) => name === "")}
        onClick={() => {
          void save(saves, theme).then((saved) => {
            if (saved) {
              picker.clear();
            }
          });
        }}
        className="inline-flex items-center justify-center gap-1 rounded-control bg-primary px-2.5 py-1 text-caption font-medium text-primary-foreground disabled:opacity-40"
      >
        <PlusIcon className="size-3" />
        Save layouts
      </button>
      <p role="status" className="text-caption text-fg-2 empty:hidden">
        {said.done}
      </p>
      <Problem text={said.problem} className="text-caption text-destructive" />
    </section>
  );
}

/** What an admin does with a layout of the company's own. */
function LayoutMenu({
  layout: { id, label, from },
  library,
  themeId,
  onChangeLibrary,
}: Pick<SaveLayoutsProps, "library" | "themeId" | "onChangeLibrary"> & {
  readonly layout: ResolvedSlideLayout;
}): ReactNode {
  const moves =
    from === "company"
      ? library.themes.map(({ id: theme, name }) => ({
          key: theme,
          words: `Move to ${name}`,
          change: (now: WorkspaceSlideLibrary) => moveLayouts(now, { layouts: [id], theme }),
        }))
      : [];
  const remove = {
    key: "",
    words: "Delete layout",
    change: (now: WorkspaceSlideLibrary) =>
      removeLayout(now, id, from === "theme" ? themeId : undefined),
  };
  return (
    <MoreMenu
      label={`Actions for ${label}`}
      className="size-6"
      menuClassName="max-h-72 overflow-y-auto"
    >
      {[...moves, remove].map(({ key, words, change }) => (
        <DropdownMenuItem
          key={key}
          className={MENU_ITEM}
          onSelect={() => {
            void onChangeLibrary(change);
          }}
        >
          {words}
        </DropdownMenuItem>
      ))}
    </MoreMenu>
  );
}

const replacedLabel = ({ overrides }: ResolvedSlideLayout): string | undefined =>
  SLIDE_LAYOUTS.find(({ name }) => name === overrides)?.label;

function LayoutRow({
  layout,
  preview,
  menu,
  onAdd,
}: {
  readonly layout: ResolvedSlideLayout;
  readonly preview: ReactNode;
  readonly menu: ReactNode;
  readonly onAdd: () => void;
}): ReactNode {
  const replaced = replacedLabel(layout);
  return (
    <div className="flex items-start gap-2.5">
      <div className="w-24 shrink-0">{preview}</div>
      <div className="min-w-0 flex-1">
        <div className="text-caption font-semibold break-words text-foreground">{layout.label}</div>
        <div className="text-caption break-words text-muted-foreground">
          {replaced === undefined ? layout.description : `In place of ${replaced}`}
        </div>
      </div>
      <div className="flex shrink-0 items-center">
        <button
          type="button"
          aria-label={`Add ${layout.label}`}
          onClick={onAdd}
          className="rounded-md p-1 hover:bg-muted"
        >
          <PlusIcon className="size-3.5" />
        </button>
        {menu}
      </div>
    </div>
  );
}

export function LayoutsTab({
  previews,
  onAddSlide,
  ...saving
}: SaveLayoutsProps & {
  readonly previews: PreviewSetting;
  readonly onAddSlide: (layout: ResolvedSlideLayout) => void;
}): ReactNode {
  const { library, themeId, onChangeLibrary } = saving;
  return (
    <div className="flex flex-col gap-4">
      {saving.slides.length === 0 ? null : <SaveLayoutsForm {...saving} />}
      <LayoutGroups setting={previews} className="flex flex-col gap-3">
        {(layout, preview) => (
          <LayoutRow
            layout={layout}
            preview={preview}
            onAdd={() => {
              onAddSlide(layout);
            }}
            menu={
              layout.from === "dipper" ? null : (
                <LayoutMenu {...{ layout, library, themeId, onChangeLibrary }} />
              )
            }
          />
        )}
      </LayoutGroups>
    </div>
  );
}
