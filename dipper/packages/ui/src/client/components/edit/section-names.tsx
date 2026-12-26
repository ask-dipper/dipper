// The names of a scatter plot's sections, changed by hand (concept/apps.md#sections): a box for
// each section, laid out as the plot is, and a tint for the one last picked.
import {
  sectionPlace,
  type ScatterComponent,
  type Section,
  type ThemeColor,
} from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { update, type SendOp } from "../../data/app-edit.ts";
import { ColorDots } from "./line-parts.tsx";
import { MENU_BOX, TitleBox } from "./title-box.tsx";

interface Place {
  readonly x: number;
  readonly y: number;
}

const isAt = (place: Place) => (section: Section) => {
  const { x, y } = sectionPlace(section);
  return x === place.x && y === place.y;
};

/** The sections with one place's replaced, or removed. */
function withSection(
  sections: readonly Section[],
  place: Place,
  next: Section | undefined,
): Section[] | null {
  const others = sections.filter((section) => !isAt(place)(section));
  const all = next === undefined ? others : [...others, next];
  return all.length === 0 ? null : all;
}

const upTo = (count: number): number[] => Array.from({ length: count }, (_, i) => i + 1);

interface SectionNamesProps {
  readonly component: ScatterComponent;
  readonly edit: SendOp;
}

export function SectionNames({ component, edit }: SectionNamesProps): ReactNode {
  const { id, sections = [] } = component;
  const [picked, setPicked] = useState<Place>();
  const save = async (place: Place, next: Section | undefined): Promise<void> =>
    edit(update(id, { sections: withSection(sections, place, next) }));
  const chosen = picked === undefined ? undefined : sections.find(isAt(picked));
  return (
    <>
      <NameGrid component={component} onPick={setPicked} onSave={save} />
      {chosen === undefined || picked === undefined ? (
        <p className="text-caption text-fg-2">Name a section to show it on the plot.</p>
      ) : (
        <Tint
          section={chosen}
          onPick={(color) => {
            const { color: _old, ...plain } = chosen;
            void save(picked, color === undefined ? plain : { ...plain, color });
          }}
        />
      )}
    </>
  );
}

/** Every section the plot's lines make, from its top left. */
function placesOf({ reference_lines: lines }: ScatterComponent): Place[] {
  const columns = upTo((lines?.x?.length ?? 0) + 1);
  const rows = upTo((lines?.y?.length ?? 0) + 1).toReversed();
  return rows.flatMap((y) => columns.map((x) => ({ x, y })));
}

interface NameGridProps {
  readonly component: ScatterComponent;
  readonly onPick: (place: Place) => void;
  readonly onSave: (place: Place, next: Section | undefined) => Promise<void>;
}

/** A box for each section, laid out as on the plot. */
function NameGrid({ component, onPick, onSave }: NameGridProps): ReactNode {
  const { reference_lines: lines, sections = [] } = component;
  const columns = (lines?.x?.length ?? 0) + 1;
  return (
    <div className="overflow-x-auto p-0.5">
      <div
        role="group"
        aria-label="Section names, laid out as on the plot"
        className="grid gap-1.5"
        style={{ gridTemplateColumns: `repeat(${String(columns)}, minmax(6rem, 1fr))` }}
      >
        {placesOf(component).map((place) => {
          const { x, y } = place;
          const held = sections.find(isAt(place));
          return (
            <div
              key={`${String(x)}-${String(y)}`}
              onFocus={() => {
                onPick(place);
              }}
            >
              <TitleBox
                title={held?.label}
                clearable
                placeholder="No name"
                label={`Section ${String(x)} from the left, ${String(y)} from the bottom`}
                className={MENU_BOX}
                onRename={async (label) =>
                  onSave(place, label === null ? undefined : { ...held, ...place, label })
                }
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface TintProps {
  readonly section: Section;
  readonly onPick: (color: ThemeColor | undefined) => void;
}

function Tint({ section, onPick }: TintProps): ReactNode {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="min-w-0 truncate text-caption text-fg-2">Tint {section.label}</span>
      <div className="flex items-center gap-2">
        <ColorDots label={`Tint ${section.label}`} value={section.color} onPick={onPick} />
        <Button
          variant="ghost"
          size="xs"
          disabled={section.color === undefined}
          onClick={() => {
            onPick(undefined);
          }}
        >
          None
        </Button>
      </div>
    </div>
  );
}
