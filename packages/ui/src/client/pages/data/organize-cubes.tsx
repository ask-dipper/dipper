import type { CubeList, CubeSection } from "@dipper/core/browser";
import { ArrowDownIcon, ArrowUpIcon, GripVerticalIcon, XIcon } from "lucide-react";
import { useState, useRef, type ReactNode, type DragEvent } from "react";
import type { Api } from "../../api.ts";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { ActionDialog } from "../../components/action-dialog.tsx";

interface Props {
  list: CubeList;
  api: Pick<Api, "organizeCubes">;
  refresh: () => void;
  onClose: () => void;
}

interface Section extends CubeSection {
  id: number;
}
type Drag = { cube: string } | { section: number };
const OTHER = -1;

function move<T>(items: T[], from: number, to: number): T[] {
  const result = [...items];
  result.splice(to, 0, ...result.splice(from, 1));
  return result;
}

function place(sections: Section[], cube: string, target: number, at?: number): Section[] {
  return sections.map((section) => {
    const cubes = section.cubes.filter((name) => name !== cube);
    if (section.id === target) {
      cubes.splice(at ?? cubes.length, 0, cube);
    }
    return { ...section, cubes };
  });
}

const control =
  "rounded-control p-1 text-fg-3 hover:bg-hover hover:text-foreground disabled:opacity-30";
function Arrows({
  label,
  index,
  count,
  onMove,
}: {
  label: string;
  index: number;
  count: number;
  onMove: (to: number) => void;
}): ReactNode {
  return (
    <>
      <button
        type="button"
        className={control}
        aria-label={`Move ${label} up`}
        disabled={index === 0}
        onClick={() => {
          onMove(index - 1);
        }}
      >
        <ArrowUpIcon className="size-4" />
      </button>
      <button
        type="button"
        className={control}
        aria-label={`Move ${label} down`}
        disabled={index === count - 1}
        onClick={() => {
          onMove(index + 1);
        }}
      >
        <ArrowDownIcon className="size-4" />
      </button>
    </>
  );
}

function problem(sections: Section[]): string | undefined {
  const names = new Set(["other"]);
  for (const section of sections) {
    const title = section.title.trim().toLowerCase();
    if (!title) {
      return "Give each section a name.";
    }
    if (names.has(title)) {
      return "Use a different name for each section. Other is reserved.";
    }
    if (!section.cubes.length) {
      return "Move a cube into each section or remove the empty section.";
    }
    names.add(title);
  }
  return undefined;
}

function useDragging(sections: Section[], set: (sections: Section[]) => void) {
  const dragging = useRef<Drag | undefined>(undefined);
  function drop(event: DragEvent, id: number, at?: number) {
    event.preventDefault();
    event.stopPropagation();
    const item = dragging.current;
    if (!item) {
      return;
    }
    if ("cube" in item) {
      set(place(sections, item.cube, id, at));
    } else if (id !== OTHER) {
      set(
        move(
          sections,
          sections.findIndex((s) => s.id === item.section),
          sections.findIndex((s) => s.id === id),
        ),
      );
    }
    dragging.current = undefined;
  }
  function handle(item: Drag) {
    return (
      <span
        draggable
        className="cursor-grab text-fg-3"
        aria-hidden="true"
        onDragStart={(event) => {
          dragging.current = item;
          event.dataTransfer.setData("text/plain", "Move");
        }}
        onDragEnd={() => {
          dragging.current = undefined;
        }}
      >
        <GripVerticalIcon className="size-4" />
      </span>
    );
  }

  return { drop, handle };
}

function useSections(list: CubeList) {
  const [sections, set] = useState<Section[]>(() =>
    (list.sections ?? []).map((section, id) => ({ ...section, id })),
  );
  const next = useRef(sections.length);
  const { drop, handle } = useDragging(sections, set);
  const titles = new Map(list.cubes.map((cube) => [cube.name, cube.title]));
  const title = (name: string) => titles.get(name) ?? name;
  const assigned = new Set(sections.flatMap((section) => section.cubes));
  const other: Section = {
    id: OTHER,
    title: "Other",
    sort: "alphabetical",
    cubes: [...titles.keys()].filter((name) => !assigned.has(name)),
  };
  function sorted(section: Section) {
    if (section.sort === "manual" || section.id === OTHER) {
      return section;
    }
    return {
      ...section,
      cubes: section.cubes.toSorted((a, b) =>
        title(a).localeCompare(title(b), "en", { sensitivity: "base", numeric: true }),
      ),
    };
  }
  function patch(section: Section, change: Partial<CubeSection>) {
    set(sections.map((item) => (item.id === section.id ? { ...section, ...change } : item)));
  }
  const add = () => {
    set([...sections, { id: next.current++, title: "", sort: "alphabetical", cubes: [] }]);
  };
  return {
    sections,
    set,
    title,
    patch,
    drop,
    handle,
    add,
    groups: [...sections.map(sorted), other],
  };
}

type Editor = ReturnType<typeof useSections>;

interface HeaderProps {
  editor: Editor;
  section: Section;
  index: number;
}

function focusNew(input: HTMLInputElement | null): void {
  if (input && !input.value) {
    input.focus();
  }
}

function SectionHeader({ editor, section, index }: HeaderProps): ReactNode {
  const { sections, set, patch, handle } = editor;
  if (section.id === OTHER) {
    return <h3 className="text-xs font-medium text-fg-3">Other</h3>;
  }
  return (
    <div className="flex items-center gap-1">
      {handle({ section: section.id })}
      <Input
        aria-label={`Section ${String(index + 1)} name`}
        className="min-w-0 flex-1"
        ref={focusNew}
        placeholder="Section name"
        required
        maxLength={80}
        value={section.title}
        onChange={(event) => {
          patch(section, { title: event.target.value });
        }}
      />
      <select
        className="max-w-28 text-xs"
        aria-label={`Sort ${section.title}`}
        value={section.sort}
        onChange={(event) => {
          patch(section, { sort: event.target.value === "manual" ? "manual" : "alphabetical" });
        }}
      >
        <option value="alphabetical">Alphabetical</option>
        <option value="manual">Manual</option>
      </select>
      <Arrows
        label={section.title}
        index={index}
        count={sections.length}
        onMove={(to) => {
          set(move(sections, index, to));
        }}
      />
      <button
        type="button"
        className={control}
        aria-label={`Remove ${section.title} section`}
        title="Remove section and move its cubes to Other"
        onClick={() => {
          set(sections.filter((item) => item.id !== section.id));
        }}
      >
        <XIcon className="size-4" />
      </button>
    </div>
  );
}

function SectionRows({ editor, section }: { editor: Editor; section: Section }): ReactNode {
  const { title, handle, sections, set, patch, drop } = editor;
  return section.cubes.map((name, index) => (
    <div
      key={name}
      className="flex items-center gap-1 py-1 text-[13px]"
      onDrop={(event) => {
        drop(event, section.id, section.sort === "manual" ? index : undefined);
      }}
    >
      {handle({ cube: name })}
      <span className="min-w-0 flex-1 truncate" title={title(name)}>
        {title(name)}
      </span>
      <select
        aria-label={`Section for ${title(name)}`}
        className="max-w-32 truncate rounded-control border px-1 py-1 text-xs text-fg-2"
        value={section.id}
        onChange={(event) => {
          set(place(sections, name, Number(event.target.value)));
        }}
      >
        {editor.groups.map((group, i) => (
          <option key={group.id} value={group.id}>
            {group.title || `Section ${String(i + 1)}`}
          </option>
        ))}
      </select>
      {section.sort === "manual" ? (
        <Arrows
          label={title(name)}
          index={index}
          count={section.cubes.length}
          onMove={(to) => {
            patch(section, { cubes: move(section.cubes, index, to) });
          }}
        />
      ) : null}
    </div>
  ));
}

export function OrganizeCubes({ list, api, refresh, onClose }: Props): ReactNode {
  // A chat write can refresh the list while this dialog still holds the original order.
  const [version] = useState(list.sectionVersion ?? "initial");
  const [originalCount] = useState(list.sections?.length ?? 0);
  const editor = useSections(list);
  const issue = problem(editor.sections);
  return (
    <ActionDialog
      title="Organize cubes"
      description="Everyone sees this order. Drag sections and cubes or use the controls. Unassigned cubes appear under Other."
      submit={{ label: "Save", busy: "Saving…" }}
      disabled={issue !== undefined}
      onClose={onClose}
      onSubmit={async () => {
        if (issue !== undefined) {
          return;
        }
        await api.organizeCubes({
          version,
          sections: editor.sections.map(({ id, title, sort, cubes }) => ({
            ...(id < originalCount ? { originalIndex: id } : {}),
            title: title.trim(),
            sort,
            cubes,
          })),
        });
        refresh();
      }}
    >
      <div className="flex max-h-[50dvh] flex-col gap-3 overflow-y-auto p-1">
        {editor.groups.map((section, index) => (
          <section
            key={section.id}
            className="border-b pb-2"
            onDragOver={(event) => {
              event.preventDefault();
            }}
            onDrop={(event) => {
              editor.drop(event, section.id);
            }}
          >
            <SectionHeader section={section} index={index} editor={editor} />
            <SectionRows section={section} editor={editor} />
            {section.cubes.length === 0 ? (
              <p className="py-2 text-xs text-fg-3">Drop cubes here</p>
            ) : null}
          </section>
        ))}
      </div>
      <Button type="button" variant="outline" onClick={editor.add}>
        Add section
      </Button>
      {issue !== undefined ? <p className="text-xs text-fg-2">{issue}</p> : null}
    </ActionDialog>
  );
}
