import { noteStates, noteTypes, type NoteFilter, type NoteView } from "@dipper/core/browser";
import { WorkingRow, type useWorking } from "./working.tsx";
import { Lock } from "lucide-react";
import type { ReactNode } from "react";
import { SearchBox } from "../../components/search-box.tsx";
import { Segmented } from "../../components/segmented.tsx";
import { Freshness, NoteIcon, select } from "./controls.tsx";

interface FilterProps {
  filter: NoteFilter;
  change: (filter: NoteFilter) => void;
  notes: NoteView[];
}

export function Filters({ filter, change, notes }: FilterProps): ReactNode {
  const homes = new Map(notes.map((note) => [note.home, note.homeTitle]));
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Segmented
        label="Visibility"
        look="view"
        choices={["All", "Personal", "Shared"].map((value) => ({ value, label: value }))}
        value={filter.visibility ?? "All"}
        onChange={(value) => {
          const { visibility, ...rest } = filter;
          change(
            value === "Personal" || value === "Shared" ? { ...rest, visibility: value } : rest,
          );
        }}
      />
      <TypeAndStatus filter={filter} change={change} />
      <select
        aria-label="Filter by home"
        className={select}
        value={filter.home ?? ""}
        onChange={(e) => {
          const { home, ...rest } = filter;
          change(e.target.value === "" ? rest : { ...rest, home: e.target.value });
        }}
      >
        <option value="">All homes</option>
        {[...homes].map(([id, title]) => (
          <option value={id} key={id}>
            {title}
          </option>
        ))}
      </select>
      <SearchBox
        words={filter.text ?? ""}
        onWords={(text) => {
          change({ ...filter, text });
        }}
        label="Search context"
        className="w-full md:ml-auto md:w-72"
      />
    </div>
  );
}

export function NoteRows({
  notes,
  active,
  working,
  open,
}: {
  notes: NoteView[];
  active: string | undefined;
  working: ReturnType<typeof useWorking>;
  open: (id: string) => void;
}): ReactNode {
  return (
    <div className="max-h-64 min-w-0 overflow-y-auto rounded-card bg-card shadow-card md:max-h-[calc(100dvh-18rem)]">
      {working.error !== undefined && (
        <p className="p-5 text-sm text-fg-2" role="alert">
          {working.error}
        </p>
      )}
      {notes.length === 0 && working.items.length === 0 && !working.busy && (
        <p className="p-5 text-sm text-fg-2">No matching notes.</p>
      )}
      {notes.map((note) => (
        <button
          key={note.id}
          type="button"
          className="grid w-full gap-2 border-b border-line-faint p-4 text-left text-sm last:border-0 hover:bg-hover focus-visible:outline-offset-[-3px] aria-current:bg-selected"
          aria-current={active === note.id}
          onClick={() => {
            open(note.id);
          }}
        >
          <span className="flex flex-wrap items-start justify-between gap-2">
            <span className="font-semibold wrap-anywhere">{note.title}</span>
            {note.status !== "Verified" && <Freshness status={note.status} />}
          </span>
          <span className="flex items-center gap-1.5 text-xs text-fg-2">
            {note.home === "personal" || note.private === true ? (
              <Lock className="size-3" />
            ) : (
              <NoteIcon type={note.type} />
            )}
            {note.homeTitle} · {note.type}
          </span>
        </button>
      ))}
      {working.items.map((note) => (
        <WorkingRow
          key={note.id}
          note={note}
          timezone={working.timezone}
          active={note.id === active}
          open={open}
        />
      ))}
    </div>
  );
}

function TypeAndStatus({ filter, change }: Pick<FilterProps, "filter" | "change">) {
  return (
    <>
      {" "}
      <select
        aria-label="Verification"
        className={select}
        value={filter.status ?? ""}
        onChange={(e) => {
          const { status, ...rest } = filter;
          const next = noteStates.find((s) => s === e.target.value);
          change(next === undefined ? rest : { ...rest, status: next });
        }}
      >
        <option value="">Any status</option>
        {noteStates.map((value) => (
          <option key={value}>{value}</option>
        ))}
      </select>
      <select
        aria-label="Filter by type"
        className={select}
        value={filter.type ?? ""}
        onChange={(e) => {
          const { type, ...rest } = filter;
          const next = noteTypes.find((s) => s === e.target.value);
          change(next === undefined ? rest : { ...rest, type: next });
        }}
      >
        <option value="">All types</option>
        {noteTypes.map((value) => (
          <option key={value}>{value}</option>
        ))}
      </select>
    </>
  );
}
