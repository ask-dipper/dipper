// Missing releases, required upgrade steps, and unreleased notes for Settings -> Stack.
import { parseReleaseNotes, type ReleaseChange, type ToolkitRelease } from "@dipper/core/browser";
import type { ReactNode } from "react";
import Markdown from "react-markdown";
import { AltText } from "../../components/alt-text.tsx";
import { StatusChip } from "../../components/status-chip.tsx";
import { counted } from "../../data/format.ts";
import { Section } from "./parts.tsx";

const NOTE_COMPONENTS = { img: AltText };

export const BREAKING = "Breaking";
export const NEEDS_STEPS = "Needs steps";

/** What an upgrade to a release asks for, or nothing when moving the pin and restarting is enough. */
export function upgradeWarning({ breaking, needsSteps }: ToolkitRelease): string | undefined {
  if (breaking) {
    return BREAKING;
  }
  return needsSteps ? NEEDS_STEPS : undefined;
}

function InlineMarkdown({ markdown }: { readonly markdown: string }): ReactNode {
  return (
    <div className="max-w-[65ch] text-body leading-relaxed text-fg-2 [&_code]:rounded-chip [&_code]:bg-sunken [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-caption [&_code]:text-foreground [&_p]:mb-1 [&_p:last-child]:mb-0">
      <Markdown skipHtml components={NOTE_COMPONENTS}>
        {markdown}
      </Markdown>
    </div>
  );
}

function UpgradeChip({ release }: { readonly release: ToolkitRelease }): ReactNode {
  const warning = upgradeWarning(release);
  return warning === undefined ? null : (
    <StatusChip tone="bg-warning-bg text-warning">{warning}</StatusChip>
  );
}

export interface ActionItem {
  readonly part: string;
  readonly version: string;
  readonly change: ReleaseChange;
}

/** Collects every breaking change and non-"none" upgrade step across missing releases. */
export function collectActionItems(
  part: string,
  releases: readonly ToolkitRelease[],
): ActionItem[] {
  const items: ActionItem[] = [];
  for (const release of releases) {
    for (const change of parseReleaseNotes(release.notes)) {
      if (change.breaking || change.upgradeStep !== undefined) {
        items.push({ part, version: release.version, change });
      }
    }
  }
  return items;
}

/** Lifts breaking changes and manual upgrade steps into one scannable checklist at the top. */
export function ActionItemsSection({
  items,
}: {
  readonly items: readonly ActionItem[];
}): ReactNode {
  if (items.length === 0) {
    return null;
  }
  return (
    <Section
      title="Before you update"
      aside={
        <span className="text-caption text-warning tabular-nums">
          {counted(items.length, "item")} to review
        </span>
      }
    >
      <ul className="divide-y">
        {items.map((item, index) => (
          <li
            key={`${item.part}-${item.version}-${String(index)}`}
            className="flex flex-col gap-1.5 px-5 py-3.5"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-caption font-semibold text-foreground tabular-nums">
                {`${item.part} ${item.version}`}
              </span>
              {item.change.breaking ? (
                <StatusChip tone="bg-warning-bg text-warning">{BREAKING}</StatusChip>
              ) : (
                <StatusChip tone="bg-warning-bg text-warning">{NEEDS_STEPS}</StatusChip>
              )}
            </div>
            <InlineMarkdown markdown={item.change.text} />
            {item.change.upgradeStep === undefined ? null : (
              <div className="mt-0.5 rounded-chip bg-sunken px-3 py-2 text-caption text-foreground">
                <span className="font-semibold">Upgrade step: </span>
                <span className="text-fg-2">{item.change.upgradeStep}</span>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}

function ChangeRow({ change }: { readonly change: ReleaseChange }): ReactNode {
  return (
    <li className="flex flex-col gap-1">
      <div className="flex items-start gap-2">
        <span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-fg-3" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-baseline gap-2">
            {change.breaking ? (
              <StatusChip tone="bg-warning-bg text-warning">{BREAKING}</StatusChip>
            ) : null}
            <InlineMarkdown markdown={change.text} />
          </div>
          {change.upgradeStep === undefined ? null : (
            <p className="text-caption text-fg-2">
              <span className="font-medium text-foreground">Upgrade step: </span>
              {change.upgradeStep}
            </p>
          )}
        </div>
      </div>
    </li>
  );
}

function releaseSummary(changes: readonly ReleaseChange[]): string {
  const breakingCount = changes.filter((each) => each.breaking).length;
  const otherCount = changes.length - breakingCount;
  if (breakingCount > 0 && otherCount > 0) {
    return `${String(breakingCount)} breaking · ${counted(otherCount, "other change")}`;
  }
  if (breakingCount > 0) {
    return `${String(breakingCount)} breaking`;
  }
  return counted(changes.length, "change");
}

function ReleaseItem({
  release,
  defaultOpen,
}: {
  readonly release: ToolkitRelease;
  readonly defaultOpen: boolean;
}): ReactNode {
  const changes = parseReleaseNotes(release.notes);
  return (
    <li className="px-5 py-3.5">
      <details open={defaultOpen} className="group">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-0.5">
          <div className="flex items-center gap-2">
            <span className="text-body font-semibold text-foreground tabular-nums">
              {release.version}
            </span>
            <UpgradeChip release={release} />
          </div>
          <span className="text-caption text-fg-3 tabular-nums">{releaseSummary(changes)}</span>
        </summary>
        <ul className="mt-3 flex flex-col gap-2.5">
          {changes.map((change, index) => (
            <ChangeRow key={`${release.version}-${String(index)}`} change={change} />
          ))}
        </ul>
      </details>
    </li>
  );
}

/** Lists every release newer than the running/pinned version, newest first. */
export function MissingReleasesSection({
  title,
  releases,
}: {
  readonly title: string;
  readonly releases: readonly ToolkitRelease[];
}): ReactNode {
  if (releases.length === 0) {
    return null;
  }
  const totalChanges = releases.reduce(
    (sum, release) => sum + parseReleaseNotes(release.notes).length,
    0,
  );
  const expandAll = releases.length === 1 || totalChanges <= 12;
  return (
    <Section
      title={title}
      aside={
        <span className="text-caption text-fg-3 tabular-nums">
          {`${counted(releases.length, "release")} behind · ${counted(totalChanges, "change")}`}
        </span>
      }
    >
      <ol className="divide-y">
        {releases.map((release, index) => (
          <ReleaseItem
            key={release.version}
            release={release}
            defaultOpen={expandAll || index === 0}
          />
        ))}
      </ol>
    </Section>
  );
}

/** Shows unreleased notes carried by a nightly build beyond the latest stable release. */
export function UnreleasedSection({
  title,
  latest,
  notes,
}: {
  readonly title: string;
  readonly latest: string | undefined;
  readonly notes: string;
}): ReactNode {
  const changes = parseReleaseNotes(notes);
  return (
    <Section
      title={title}
      aside={
        latest === undefined ? undefined : (
          <span className="text-caption text-fg-3 tabular-nums">{`Beyond ${latest}`}</span>
        )
      }
    >
      <ul className="flex flex-col gap-2.5 px-5 py-4">
        {changes.map((change, index) => (
          <ChangeRow key={`unreleased-${String(index)}`} change={change} />
        ))}
      </ul>
    </Section>
  );
}
