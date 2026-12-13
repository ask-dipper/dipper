import { Choice, type ChoiceOption } from "../../inputs/fields.tsx";
import {
  noteTypes,
  type NoteType,
  type NoteView,
  type NoteObject,
  todayIn,
} from "@dipper/core/browser";
import {
  Bookmark,
  BookOpen,
  Eye,
  ListChecks,
  ListOrdered,
  Signpost,
  SlidersHorizontal,
  StickyNote,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { formatDay } from "../../data/format.ts";

const icons: Record<NoteType, LucideIcon> = {
  Preference: SlidersHorizontal,
  Convention: BookOpen,
  Observation: Eye,
  Decision: Signpost,
  Reference: Bookmark,
  Instruction: ListOrdered,
  Checklist: ListChecks,
  Note: StickyNote,
};
export function NoteIcon({ type }: { type: NoteType }): ReactNode {
  const Icon = icons[type];
  return <Icon aria-hidden className="size-4 shrink-0" />;
}
export function homeOptions(items: NoteObject[], homes = items): ChoiceOption[] {
  const names = new Map(homes.map((home) => [home.id, home.title]));
  return items.map(({ id, kind, title, parent }) => {
    const owner = parent === undefined ? undefined : names.get(parent);
    return { value: id, label: `${kind} · ${owner !== undefined ? `${owner} / ` : ""}${title}` };
  });
}
const tones: Record<NoteView["status"], string> = {
  Stale: "bg-warning-bg text-warning",
  Disputed: "bg-bad-bg text-bad",
  Unverified: "bg-sunken text-fg-2",
  Verified: "bg-good-bg text-good",
};
export function Freshness({ status }: { status: NoteView["status"] }): ReactNode {
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${tones[status]}`}>
      {status}
    </span>
  );
}
export const field =
  "mt-1 block w-full rounded-control border border-input bg-background px-3 py-2 text-sm font-normal text-foreground focus-visible:outline-ring";
export function ReviewDays({
  days,
  set,
}: {
  days: number;
  set: (value: number) => void;
}): ReactNode {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="mr-auto">Verify for</span>
      {[7, 30, 90, 180].map((n) => (
        <Button
          key={n}
          type="button"
          size="xs"
          variant={days === n ? "secondary" : "ghost"}
          aria-pressed={days === n}
          onClick={() => {
            set(n);
          }}
        >
          {n} days
        </Button>
      ))}
      <label className="inline-flex items-center gap-2">
        Days
        <input
          type="number"
          min={1}
          max={180}
          required
          className={`${field} mt-0 w-20`}
          value={days || ""}
          onChange={(e) => {
            set(Number(e.target.value));
          }}
        />
      </label>
    </div>
  );
}
export function dateLabel(instant: string, timezone: string): string {
  return formatDay(todayIn(timezone, new Date(instant)));
}

interface FilterChoiceProps<T extends string> {
  label: string;
  placeholder: string;
  value: T | undefined;
  choices: readonly T[];
  choose: (value: T | undefined) => void;
}

export function FilterChoice<T extends string>({
  label,
  placeholder,
  value,
  choices,
  choose,
}: FilterChoiceProps<T>): ReactNode {
  return (
    <Choice
      label={label}
      value={value ?? ""}
      options={[
        { value: "", label: placeholder },
        ...choices.map((name) => ({ value: name, label: name })),
      ]}
      onChange={(next) => {
        choose(choices.find((option) => option === next));
      }}
    />
  );
}

export function TypeFilter<T extends { type?: NoteType }>({
  filter,
  change,
  label,
}: {
  filter: T;
  change: (next: T) => void;
  label: string;
}): ReactNode {
  return (
    <FilterChoice
      label={label}
      placeholder="All types"
      value={filter.type}
      choices={noteTypes}
      choose={(type) => {
        const next = { ...filter };
        if (type === undefined) {
          delete next.type;
        } else {
          next.type = type;
        }
        change(next);
      }}
    />
  );
}
