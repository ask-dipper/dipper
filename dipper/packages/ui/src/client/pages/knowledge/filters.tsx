// The search box and what narrows the list. Everyone can look for words, a kind and a topic.
// Developers and admins also narrow by subject, person, source, use and time.
import type { AppSummary, ContextItem } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { SearchBox } from "../../components/search-box.tsx";
import { Segmented } from "../../components/segmented.tsx";
import { PillChoice } from "../../inputs/fields.tsx";
import {
  COMPANY_KINDS,
  KINDS,
  subjectKey,
  subjectWords,
  USES,
  writerOf,
  type Filters,
} from "./entries.ts";

/** What the entries read so far have, for the filters to offer. It only grows during a visit. */
export interface Found {
  readonly topics: readonly string[];
  readonly authors: readonly string[];
  readonly sources: readonly string[];
  readonly subjects: ContextItem["subjects"];
}

export const NOTHING_FOUND: Found = { topics: [], authors: [], sources: [], subjects: [] };

const joined = (known: readonly string[], more: readonly string[]): readonly string[] => {
  const all = new Set([...known, ...more]);
  return all.size === known.length ? known : [...all];
};

/** What was found with these entries' own, or the same object when they add nothing. */
export function withFound(found: Found, items: readonly ContextItem[]): Found {
  const keys = new Set(found.subjects.map(subjectKey));
  const subjects = items
    .filter(({ type }) => type !== "event")
    .flatMap((item) => item.subjects)
    .filter((subject) => {
      const added = !keys.has(subjectKey(subject));
      keys.add(subjectKey(subject));
      return added;
    });
  const next: Found = {
    topics: joined(
      found.topics,
      items.flatMap(({ topics }) => topics),
    ),
    authors: joined(
      found.authors,
      items.flatMap(({ author }) => author ?? []),
    ),
    sources: joined(
      found.sources,
      items.flatMap(({ source }) => (source === "" ? [] : source)),
    ),
    subjects: subjects.length === 0 ? found.subjects : [...found.subjects, ...subjects],
  };
  const same =
    next.topics === found.topics &&
    next.authors === found.authors &&
    next.sources === found.sources &&
    next.subjects === found.subjects;
  return same ? found : next;
}

interface FilterBarProps {
  readonly found: Found;
  readonly builder: boolean;
  readonly me: string | null;
  readonly apps: readonly AppSummary[];
  /** The words as the person types them. */
  readonly typed: string;
  readonly onType: (words: string) => void;
  readonly filters: Filters;
  readonly onChange: (part: Partial<Filters>) => void;
}

interface Option {
  readonly value: string;
  readonly label: string;
}

const choices = (any: string, options: readonly Option[]): readonly Option[] => [
  { value: "", label: any },
  ...options.toSorted((a, b) => a.label.localeCompare(b.label)),
];

const plain = (values: readonly string[]): readonly Option[] =>
  values.map((value) => ({ value, label: value }));

const WHEN = [
  { value: "", label: "Any time" },
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
];

const USE_CHOICES = [
  { value: "always", label: USES.always.short },
  { value: "automatic", label: USES.automatic.short },
  { value: "on_demand", label: USES.on_demand.short },
] as const;

function BuilderFilters({ found, me, apps, filters, onChange }: FilterBarProps): ReactNode {
  return (
    <>
      <PillChoice
        label="About"
        value={filters.about === undefined ? "" : subjectKey(filters.about)}
        options={choices(
          "Anything",
          found.subjects.map((subject) => ({
            value: subjectKey(subject),
            label: subjectWords(subject, apps),
          })),
        )}
        onChange={(picked) => {
          onChange({ about: found.subjects.find((each) => subjectKey(each) === picked) });
        }}
      />
      <PillChoice
        label="By"
        value={filters.by}
        options={choices(
          "Anyone",
          found.authors.map((author) => ({ value: author, label: writerOf(author, me) })),
        )}
        onChange={(by) => {
          onChange({ by });
        }}
      />
      <PillChoice
        label="Source"
        value={filters.source}
        options={choices("Anywhere", plain(found.sources))}
        onChange={(source) => {
          onChange({ source });
        }}
      />
      <PillChoice
        label="Used"
        value={filters.use}
        options={[{ value: "", label: "Any way" }, ...USE_CHOICES]}
        onChange={(picked) => {
          onChange({ use: USE_CHOICES.find(({ value }) => value === picked)?.value ?? "" });
        }}
      />
      <PillChoice
        label="Written"
        value={filters.days}
        options={WHEN}
        onChange={(days) => {
          onChange({ days });
        }}
      />
    </>
  );
}

export function FilterBar(props: FilterBarProps): ReactNode {
  const { found, builder, typed, onType, filters, onChange } = props;
  const topics = joined(found.topics, filters.topic === "" ? [] : [filters.topic]);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <SearchBox label="Search" words={typed} onWords={onType} className="w-48" />
      <Segmented
        look="range"
        label="Kind"
        value={filters.kind}
        onChange={(kind) => {
          onChange({ kind });
        }}
        choices={[
          { value: "all", label: "All" },
          ...COMPANY_KINDS.map((value) => ({ value, label: KINDS[value].plural })),
          ...(builder ? [{ value: "changes" as const, label: "Changes" }] : []),
        ]}
      />
      {topics.length === 0 ? null : (
        <PillChoice
          label="Topic"
          value={filters.topic}
          options={choices("Any", plain(topics))}
          onChange={(topic) => {
            onChange({ topic });
          }}
        />
      )}
      {builder ? <BuilderFilters {...props} /> : null}
    </div>
  );
}
