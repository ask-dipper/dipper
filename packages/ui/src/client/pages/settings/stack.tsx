// Stack, where admins, developers, and Dipper's support account see the Dipper release and, when
// configured, the Pipelines toolkit version running this workspace (concept/settings.md).
import type { PipelinesVersion, StackInfo, ToolkitRelease } from "@dipper/core/browser";
import { useCallback, type ReactNode } from "react";
import Markdown from "react-markdown";
import type { Api } from "../../api.ts";
import { StatusChip } from "../../components/status-chip.tsx";
import { counted } from "../../data/format.ts";
import { useLoad } from "../../data/load.ts";
import { Loaded } from "../../states/loaded.tsx";
import { PanelHeader, Row, Rows, Section } from "./parts.tsx";

export type StackApi = Pick<Api, "getStack">;

function AltText({ alt }: { readonly alt?: string | undefined }): ReactNode {
  return alt;
}

const NOTE_COMPONENTS = { img: AltText };

function ReleaseNotesBody({ markdown }: { readonly markdown: string }): ReactNode {
  return (
    <div className="max-w-[65ch] text-[13.5px] leading-relaxed text-fg-2 [&_code]:rounded [&_code]:bg-sunken [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[12px] [&_code]:text-foreground [&_li]:ml-4 [&_p]:mb-1.5 [&_p:last-child]:mb-0 [&_ul]:flex [&_ul]:list-disc [&_ul]:flex-col [&_ul]:gap-1">
      <Markdown skipHtml components={NOTE_COMPONENTS}>
        {markdown}
      </Markdown>
    </div>
  );
}

function PipelinesChip({ pipelines }: { readonly pipelines: PipelinesVersion }): ReactNode {
  if (pipelines.pinned === "nightly") {
    const label =
      pipelines.latest === undefined ? "Nightly" : `Unreleased beyond ${pipelines.latest}`;
    return <StatusChip tone="bg-neutral-bg text-neutral">{label}</StatusChip>;
  }
  if (pipelines.newer === undefined) {
    return null;
  }
  if (pipelines.newer.length === 0) {
    return <StatusChip tone="bg-good-bg text-good">No newer release in local notes</StatusChip>;
  }
  const latest = pipelines.latest ?? pipelines.newer.at(-1)?.version;
  const breaking = pipelines.newer.some((release) => release.breaking);
  if (latest === undefined) {
    return null;
  }
  return breaking ? (
    <StatusChip tone="bg-warning-bg text-warning">{`${latest} available · Breaking`}</StatusChip>
  ) : (
    <StatusChip tone="bg-selected text-foreground">{`${latest} available`}</StatusChip>
  );
}

function PipelinesStatus({ pipelines }: { readonly pipelines: PipelinesVersion }): ReactNode {
  const versionClass =
    pipelines.pinned === "nightly"
      ? "font-semibold text-foreground"
      : "font-semibold text-foreground tabular-nums";
  return (
    <>
      <span className={versionClass}>{pipelines.pinned}</span>
      <PipelinesChip pipelines={pipelines} />
    </>
  );
}

function NewerReleases({ releases }: { readonly releases: readonly ToolkitRelease[] }): ReactNode {
  const count = releases.length;
  return (
    <Section
      title="Newer Pipelines releases"
      aside={
        <span className="text-[12px] text-fg-3 tabular-nums">
          {counted(count, "release")} behind
        </span>
      }
    >
      <ol className="divide-y">
        {releases.map((release) => (
          <li key={release.version} className="flex flex-col gap-2 px-5 py-4">
            <div className="flex items-center gap-2">
              <span className="text-[14px] font-semibold text-foreground tabular-nums">
                {release.version}
              </span>
              {release.breaking ? (
                <StatusChip tone="bg-warning-bg text-warning">Breaking</StatusChip>
              ) : null}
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
      title="Unreleased Pipelines changes"
      aside={
        latest === undefined ? undefined : (
          <span className="text-[12px] text-fg-3 tabular-nums">{`Beyond ${latest}`}</span>
        )
      }
    >
      <div className="px-5 py-4">
        <ReleaseNotesBody markdown={notes} />
      </div>
    </Section>
  );
}

function unreleasedNotes(pipelines: PipelinesVersion | undefined): string | undefined {
  if (pipelines?.pinned !== "nightly" || pipelines.unreleased === undefined) {
    return undefined;
  }
  return pipelines.unreleased.length > 0 ? pipelines.unreleased : undefined;
}

function StackDetails({ stack }: { readonly stack: StackInfo }): ReactNode {
  const { pipelines } = stack;
  const newer = pipelines?.newer?.toReversed() ?? [];
  const unreleased = unreleasedNotes(pipelines);
  return (
    <>
      <Section title="Versions">
        <Rows>
          <Row label="Dipper" hint="Web app and server.">
            <span className="font-semibold text-foreground tabular-nums">{stack.dipper}</span>
          </Row>
          {pipelines === undefined ? null : (
            <Row label="Pinned Pipelines version" hint="Source loaders and staging.">
              <PipelinesStatus pipelines={pipelines} />
            </Row>
          )}
        </Rows>
      </Section>
      {newer.length > 0 ? <NewerReleases releases={newer} /> : null}
      {unreleased === undefined ? null : (
        <UnreleasedChanges latest={pipelines?.latest} notes={unreleased} />
      )}
    </>
  );
}

export function StackSection({ api }: { readonly api: StackApi }): ReactNode {
  const load = useLoad(useCallback(async () => api.getStack(), [api]));
  const intro =
    load.state === "loaded" && load.value.pipelines === undefined
      ? "The Dipper version running this workspace."
      : "The running Dipper version and pinned Pipelines version for this workspace.";
  return (
    <div className="flex flex-col gap-5">
      <PanelHeader title="Stack" intro={intro} />
      <Loaded load={load}>{(stack) => <StackDetails stack={stack} />}</Loaded>
    </div>
  );
}
