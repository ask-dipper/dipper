// Stack, where admins, developers, and Dipper's support account see the Dipper release and, when
// configured, the Dipper Connectors version running this workspace (concept/settings.md).
import type { ConnectorsVersion, StackInfo, ToolkitRelease } from "@dipper/core/browser";
import { useCallback, type ReactNode } from "react";
import Markdown from "react-markdown";
import type { Api } from "../../api.ts";
import { AltText } from "../../components/alt-text.tsx";
import { StatusChip } from "../../components/status-chip.tsx";
import { counted } from "../../data/format.ts";
import { useLoad } from "../../data/load.ts";
import { Loaded } from "../../states/loaded.tsx";
import { Row, Rows, Section, SettingsPanel } from "./parts.tsx";

export type StackApi = Pick<Api, "getStack">;

const NOTE_COMPONENTS = { img: AltText };

function ReleaseNotesBody({ markdown }: { readonly markdown: string }): ReactNode {
  return (
    <div className="max-w-[65ch] text-body leading-relaxed text-fg-2 [&_code]:rounded-chip [&_code]:bg-sunken [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-caption [&_code]:text-foreground [&_li]:ml-4 [&_p]:mb-1.5 [&_p:last-child]:mb-0 [&_ul]:flex [&_ul]:list-disc [&_ul]:flex-col [&_ul]:gap-1">
      <Markdown skipHtml components={NOTE_COMPONENTS}>
        {markdown}
      </Markdown>
    </div>
  );
}

const BREAKING = "Breaking";
const NEEDS_STEPS = "Needs steps";

/** What an upgrade to a release asks for, or nothing when moving the pin and restarting is enough. */
function upgradeWarning({ breaking, needsSteps }: ToolkitRelease): string | undefined {
  if (breaking) {
    return BREAKING;
  }
  return needsSteps ? NEEDS_STEPS : undefined;
}

function ConnectorsChip({ connectors }: { readonly connectors: ConnectorsVersion }): ReactNode {
  if (connectors.pinned === "nightly") {
    const label =
      connectors.latest === undefined ? "Nightly" : `Unreleased beyond ${connectors.latest}`;
    return <StatusChip tone="bg-neutral-bg text-neutral">{label}</StatusChip>;
  }
  if (connectors.newer === undefined) {
    return null;
  }
  if (connectors.newer.length === 0) {
    return <StatusChip tone="bg-good-bg text-good">No newer release in local notes</StatusChip>;
  }
  const latest = connectors.latest ?? connectors.newer.at(-1)?.version ?? "";
  const warnings = connectors.newer.map(upgradeWarning);
  const warning = [BREAKING, NEEDS_STEPS].find((each) => warnings.includes(each));
  return (
    <StatusChip
      tone={warning === undefined ? "bg-selected text-foreground" : "bg-warning-bg text-warning"}
    >
      {`${latest} available${warning === undefined ? "" : ` · ${warning}`}`}
    </StatusChip>
  );
}

function UpgradeChip({ release }: { readonly release: ToolkitRelease }): ReactNode {
  const warning = upgradeWarning(release);
  return warning === undefined ? null : (
    <StatusChip tone="bg-warning-bg text-warning">{warning}</StatusChip>
  );
}

function NewerReleases({ releases }: { readonly releases: readonly ToolkitRelease[] }): ReactNode {
  const count = releases.length;
  return (
    <Section
      title="Newer Dipper Connectors releases"
      aside={
        <span className="text-caption text-fg-3 tabular-nums">
          {counted(count, "release")} behind
        </span>
      }
    >
      <ol className="divide-y">
        {releases.map((release) => (
          <li key={release.version} className="flex flex-col gap-2 px-5 py-4">
            <div className="flex items-center gap-2">
              <span className="text-body font-semibold text-foreground tabular-nums">
                {release.version}
              </span>
              <UpgradeChip release={release} />
            </div>
            <ReleaseNotesBody markdown={release.notes} />
          </li>
        ))}
      </ol>
    </Section>
  );
}

function UnreleasedChanges({
  latest,
  notes,
}: {
  readonly latest: string | undefined;
  readonly notes: string;
}): ReactNode {
  return (
    <Section
      title="Unreleased Dipper Connectors changes"
      aside={
        latest === undefined ? undefined : (
          <span className="text-caption text-fg-3 tabular-nums">{`Beyond ${latest}`}</span>
        )
      }
    >
      <div className="px-5 py-4">
        <ReleaseNotesBody markdown={notes} />
      </div>
    </Section>
  );
}

const unreleasedNotes = (connectors: ConnectorsVersion | undefined): string | undefined =>
  connectors?.pinned === "nightly" && connectors.unreleased !== ""
    ? connectors.unreleased
    : undefined;

function StackDetails({ stack }: { readonly stack: StackInfo }): ReactNode {
  const { connectors } = stack;
  const newer = connectors?.newer?.toReversed() ?? [];
  const unreleased = unreleasedNotes(connectors);
  return (
    <>
      <Section title="Versions">
        <Rows>
          <Row label="Dipper" hint="Web app and server.">
            <span className="font-semibold text-foreground tabular-nums">{stack.dipper}</span>
          </Row>
          {connectors === undefined ? null : (
            <Row label="Dipper Connectors" hint="Pinned version of the standard connector library.">
              <span className="font-semibold text-foreground tabular-nums">
                {connectors.pinned}
              </span>
              <ConnectorsChip connectors={connectors} />
            </Row>
          )}
        </Rows>
      </Section>
      {newer.length > 0 ? <NewerReleases releases={newer} /> : null}
      {unreleased === undefined ? null : (
        <UnreleasedChanges latest={connectors?.latest} notes={unreleased} />
      )}
    </>
  );
}

export function StackSection({ api }: { readonly api: StackApi }): ReactNode {
  const load = useLoad(useCallback(async () => api.getStack(), [api]));
  const intro =
    load.state === "loaded" && load.value.connectors === undefined
      ? "The Dipper version running this workspace."
      : "The app and connector library versions for this workspace.";
  return (
    <SettingsPanel title="Stack" intro={intro}>
      <Loaded load={load}>{(stack) => <StackDetails stack={stack} />}</Loaded>
    </SettingsPanel>
  );
}
