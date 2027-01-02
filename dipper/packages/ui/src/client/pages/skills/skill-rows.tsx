// List rows, grouped containers, toolbar, and empty states for the Skills page.
import type { SkillSummary } from "@dipper/core/browser";
import {
  ChevronRightIcon,
  FileTextIcon,
  HammerIcon,
  LockIcon,
  PlusIcon,
  UsersIcon,
} from "lucide-react";
import { memo, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { Bird } from "../../brand/bird.tsx";
import { CARD } from "../../components/card-style.ts";
import { Pill } from "../../components/pill.tsx";
import { SearchBox } from "../../components/search-box.tsx";
import { KindChip, StatusChip } from "../../components/status-chip.tsx";
import { Tag } from "../../components/tag.tsx";
import { KIND_META, skillTitle, type ScopeCounts, type ScopeFilter } from "./skills-model.ts";

export function KindBadge({ skill }: { readonly skill: SkillSummary }): ReactNode {
  const meta = KIND_META[skill.kind];
  return <KindChip icon={meta.icon}>{meta.label}</KindChip>;
}

export function SkillIconTile({
  skill,
  large = false,
}: {
  readonly skill: SkillSummary;
  readonly large?: boolean;
}): ReactNode {
  const Icon = skill.builds === true ? HammerIcon : KIND_META[skill.kind].icon;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-md bg-sunken",
        large ? "size-10" : "size-8",
        skill.off === true ? "text-fg-3" : "text-fg-2",
      )}
    >
      <Icon className={large ? "size-5" : "size-4"} />
    </span>
  );
}

function SkillAudience({ skill }: { readonly skill: SkillSummary }): ReactNode {
  if (skill.audience === undefined) {
    return null;
  }
  if (skill.kind === "personal") {
    const isPrivate = skill.audience.toLowerCase().startsWith("only ");
    const Icon = isPrivate ? LockIcon : UsersIcon;
    return (
      <span className="inline-flex items-center gap-1 text-caption text-fg-3">
        <Icon className="size-3" aria-hidden="true" />
        {skill.audience}
      </span>
    );
  }
  return <span className="text-caption text-fg-3">{skill.audience}</span>;
}

interface SkillRowProps {
  readonly skill: SkillSummary;
  readonly selected: boolean;
  readonly narrowOpen: boolean;
  readonly tabbable: boolean;
  readonly onSelect: (name: string) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, name: string) => void;
}

function rowHighlight(selected: boolean, narrowOpen: boolean): string {
  if (!selected) {
    return "hover:bg-hover";
  }
  return narrowOpen ? "bg-selected" : "hover:bg-hover lg:bg-selected";
}

function SkillRowMeta({ skill }: { readonly skill: SkillSummary }): ReactNode {
  const inputCount = skill.inputs?.length ?? 0;
  const hasOutput = (skill.output?.length ?? 0) > 0;
  return (
    <span className="flex flex-wrap items-center gap-3 pt-0.5">
      <SkillAudience skill={skill} />
      {inputCount > 0 ? (
        <span className="text-caption text-fg-3 tabular-nums">
          {inputCount} {inputCount === 1 ? "input" : "inputs"}
        </span>
      ) : null}
      {hasOutput ? (
        <span className="inline-flex items-center gap-1 text-caption text-fg-3">
          <FileTextIcon className="size-3" aria-hidden="true" />
          Returns a table
        </span>
      ) : null}
    </span>
  );
}

const SkillRow = memo(function SkillRow({
  skill,
  selected,
  narrowOpen,
  tabbable,
  onSelect,
  onKeyDown,
}: SkillRowProps): ReactNode {
  const isOff = skill.off === true;
  return (
    <li>
      <button
        type="button"
        data-skill={skill.name}
        tabIndex={tabbable ? 0 : -1}
        aria-current={selected ? "true" : undefined}
        onClick={() => {
          onSelect(skill.name);
        }}
        onKeyDown={(event) => {
          onKeyDown(event, skill.name);
        }}
        className={cn(
          "-outline-offset-3 flex w-full items-center gap-3.5 px-5 py-3.5 text-left transition-colors",
          rowHighlight(selected, narrowOpen),
        )}
      >
        <SkillIconTile skill={skill} />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2">
            <strong
              className={cn("text-body font-semibold", isOff ? "text-fg-2" : "text-foreground")}
            >
              {skillTitle(skill)}
            </strong>
            <code className="font-mono text-caption text-fg-3">/{skill.name}</code>
            {skill.builds === true ? <Tag>Builder</Tag> : null}
            {isOff ? <StatusChip tone="bg-neutral-bg text-neutral">Off</StatusChip> : null}
          </span>
          <span title={skill.description} className="line-clamp-1 text-caption text-fg-2">
            {skill.description}
          </span>
          <SkillRowMeta skill={skill} />
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-fg-3 lg:hidden" aria-hidden="true" />
      </button>
    </li>
  );
});

export interface SkillGroupListProps {
  readonly label: string;
  readonly items: readonly SkillSummary[];
  readonly selectedName: string | undefined;
  readonly narrowOpen: boolean;
  readonly tabbableName: string | undefined;
  readonly onSelect: (name: string) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, name: string) => void;
}

export function SkillGroupList({
  label,
  items,
  selectedName,
  narrowOpen,
  tabbableName,
  onSelect,
  onKeyDown,
}: SkillGroupListProps): ReactNode {
  return (
    <ul aria-label={label} className={cn(CARD, "divide-y overflow-hidden")}>
      {items.map((skill) => (
        <SkillRow
          key={skill.name}
          skill={skill}
          selected={selectedName === skill.name}
          narrowOpen={narrowOpen}
          tabbable={tabbableName === skill.name}
          onSelect={onSelect}
          onKeyDown={onKeyDown}
        />
      ))}
    </ul>
  );
}

interface SkillToolbarProps {
  readonly searchWrapRef: RefObject<HTMLDivElement | null>;
  readonly query: string;
  readonly scope: ScopeFilter;
  readonly counts: ScopeCounts;
  readonly offCount: number;
  readonly showOff: boolean;
  readonly onQuery: (next: string) => void;
  readonly onScope: (next: ScopeFilter) => void;
  readonly onToggleShowOff: () => void;
}

export function SkillToolbar({
  searchWrapRef,
  query,
  scope,
  counts,
  offCount,
  showOff,
  onQuery,
  onScope,
  onToggleShowOff,
}: SkillToolbarProps): ReactNode {
  const pills: readonly (readonly [ScopeFilter, string])[] = [
    ["all", `All (${String(counts.all)})`],
    ["client", `Workspace (${String(counts.client)})`],
    ["personal", `Personal (${String(counts.personal)})`],
    ["built-in", `Built-in (${String(counts["built-in"])})`],
  ];

  return (
    <div className="flex flex-wrap items-center gap-3">
      <div ref={searchWrapRef} className="w-full sm:w-[260px]">
        <SearchBox
          label="Search skills"
          size="small"
          className="w-full"
          words={query}
          onWords={onQuery}
        />
      </div>

      <div role="group" aria-label="Skill scope" className="flex flex-wrap gap-1.5">
        {pills.map(([value, label]) => (
          <Pill
            key={value}
            selected={scope === value}
            onClick={() => {
              onScope(value);
            }}
          >
            {label}
          </Pill>
        ))}
      </div>

      {offCount > 0 ? (
        <div className="lg:ml-auto">
          <Pill selected={showOff} onClick={onToggleShowOff}>
            Show switched off ({offCount})
          </Pill>
        </div>
      ) : null}
    </div>
  );
}

interface EmptySkillsProps {
  readonly scope: ScopeFilter;
  readonly query: string;
  readonly canCreate: boolean;
  readonly onClear: () => void;
  readonly onCreate: () => void;
}

export function EmptySkills({
  scope,
  query,
  canCreate,
  onClear,
  onCreate,
}: EmptySkillsProps): ReactNode {
  const hasQuery = query.trim() !== "";
  return (
    <div className={cn(CARD, "flex flex-col items-center gap-1.5 px-6 py-12 text-center")}>
      <Bird size={48} blinks className="mb-2" />
      {hasQuery ? (
        <>
          <p className="text-label font-medium text-fg-2">No skills match “{query.trim()}”.</p>
          <p className="mb-2 text-caption text-fg-3">
            Try a slash command name, keyword, or clear the search.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={onClear}>
            Clear search
          </Button>
        </>
      ) : scope === "personal" ? (
        <>
          <p className="text-label font-medium text-fg-2">No personal skills yet</p>
          <p className="mb-2 max-w-sm text-caption text-pretty text-fg-3">
            Turn any repeatable analysis into a personal skill in chat. Start private, then share
            with teammates whenever you’re ready.
          </p>
          {canCreate ? (
            <Button type="button" size="sm" onClick={onCreate}>
              <PlusIcon className="size-3.5" aria-hidden="true" />
              Create a personal skill
            </Button>
          ) : null}
        </>
      ) : (
        <>
          <p className="text-label font-medium text-fg-2">No skills in this view</p>
          <p className="text-caption text-fg-3">
            Try switching scopes or showing switched-off skills.
          </p>
        </>
      )}
    </div>
  );
}
