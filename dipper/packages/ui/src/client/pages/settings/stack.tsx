// Stack, where admins, developers, and Dipper's support account see the Dipper release and, when
// configured, the Dipper Connectors version running this workspace, whether updates are available,
// and what changes are missing (concept/settings.md).
import {
  listed,
  type ConnectorsVersion,
  type DipperVersion,
  type StackInfo,
  type ToolkitRelease,
} from "@dipper/core/browser";
import { RefreshCw } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import type { Api } from "../../api.ts";
import { StatusChip } from "../../components/status-chip.tsx";
import { counted } from "../../data/format.ts";
import { useLoad } from "../../data/load.ts";
import { sinceText } from "../../data/when.ts";
import { Loaded } from "../../states/loaded.tsx";
import { Row, Rows, Section, SettingsPanel } from "./parts.tsx";
import {
  ActionItemsSection,
  BREAKING,
  collectActionItems,
  MissingReleasesSection,
  NEEDS_STEPS,
  UnreleasedSection,
  upgradeWarning,
} from "./stack-releases.tsx";

export type StackApi = Pick<Api, "getStack">;

interface VersionState {
  readonly current: string;
  readonly pinned?: string | undefined;
  readonly latest?: string | undefined;
  readonly newer?: readonly ToolkitRelease[] | undefined;
  readonly unreleased?: string | undefined;
}

const isNightly = (version: string): boolean =>
  version === "nightly" || version.startsWith("nightly-");

const hasRestartPending = (dipper: DipperVersion): boolean => {
  if (dipper.pinned === undefined) {
    return false;
  }
  if (dipper.pinned === "nightly" && isNightly(dipper.running)) {
    return false;
  }
  return dipper.pinned !== dipper.running;
};

function strongestWarning(releases: readonly ToolkitRelease[]): string | undefined {
  const warnings = releases.map(upgradeWarning);
  return [BREAKING, NEEDS_STEPS].find((each) => warnings.includes(each));
}

function VersionChip({ state }: { readonly state: VersionState }): ReactNode {
  if (isNightly(state.current)) {
    const label = state.latest === undefined ? "Nightly" : `Nightly · beyond ${state.latest}`;
    return <StatusChip tone="bg-neutral-bg text-neutral">{label}</StatusChip>;
  }
  if (state.newer === undefined) {
    return null;
  }
  if (state.newer.length === 0) {
    return <StatusChip tone="bg-good-bg text-good">Up to date</StatusChip>;
  }
  const latest = state.latest ?? state.newer.at(-1)?.version ?? "";
  const warning = strongestWarning(state.newer);
  return (
    <StatusChip
      tone={warning === undefined ? "bg-selected text-foreground" : "bg-warning-bg text-warning"}
    >
      {`${latest} available${warning === undefined ? "" : ` · ${warning}`}`}
    </StatusChip>
  );
}

interface UpdateCandidate {
  readonly name: string;
  readonly latest: string;
  readonly behind: number;
  readonly warning: string | undefined;
}

function candidateFor(name: string, state: VersionState | undefined): UpdateCandidate | undefined {
  if (state?.newer === undefined || state.newer.length === 0) {
    return undefined;
  }
  const latest = state.latest ?? state.newer.at(-1)?.version ?? "";
  return {
    name,
    latest,
    behind: state.newer.length,
    warning: strongestWarning(state.newer),
  };
}

function AvailableBanner({
  candidates,
}: {
  readonly candidates: readonly UpdateCandidate[];
}): ReactNode {
  const warning = [BREAKING, NEEDS_STEPS].find((level) =>
    candidates.some((each) => each.warning === level),
  );
  const summary = listed(
    candidates.map(
      (each) => `${each.name} ${each.latest} (${counted(each.behind, "release")} behind)`,
    ),
  );
  const needsReview = warning !== undefined;
  const tone = needsReview
    ? "border-warning/25 bg-warning-bg/60 text-foreground"
    : "bg-info-bg text-foreground";
  const heading =
    warning === BREAKING
      ? "Breaking update available"
      : needsReview
        ? "Update available — steps required"
        : "Update available — restart only";
  const guidance = needsReview
    ? "Review the steps below before updating. Automatic nightly updates pause here until reviewed."
    : "No manual steps required. Automatic nightly updates apply this on the next run.";
  return (
    <div role="status" className={`flex flex-col gap-1 rounded-card border px-5 py-4 ${tone}`}>
      <p className="text-body font-semibold">{heading}</p>
      <p className="text-body text-fg-2">{`${summary} available. ${guidance}`}</p>
    </div>
  );
}

function isAllUpToDate(dipper: DipperVersion, connectors: ConnectorsVersion | undefined): boolean {
  const knowsDipper = dipper.newer !== undefined;
  const knowsConnectors = connectors === undefined || connectors.newer !== undefined;
  const allNightly =
    isNightly(dipper.running) && (connectors === undefined || isNightly(connectors.pinned));
  return knowsDipper && knowsConnectors && !allNightly;
}

function UpdateBanner({
  dipper,
  connectors,
  restartPending,
}: {
  readonly dipper: DipperVersion;
  readonly connectors: ConnectorsVersion | undefined;
  readonly restartPending: boolean;
}): ReactNode {
  const dipperState: VersionState = { ...dipper, current: dipper.running };
  const connectorsState: VersionState | undefined =
    connectors === undefined ? undefined : { ...connectors, current: connectors.pinned };
  const candidates = [
    candidateFor("Dipper", dipperState),
    candidateFor("Dipper Connectors", connectorsState),
  ].filter((each): each is UpdateCandidate => each !== undefined);

  if (candidates.length > 0) {
    return <AvailableBanner candidates={candidates} />;
  }
  if (restartPending && dipper.pinned !== undefined) {
    return (
      <div
        role="status"
        className="flex flex-col gap-1 rounded-card border border-warning/25 bg-warning-bg/60 px-5 py-4 text-foreground"
      >
        <p className="text-body font-semibold">Restart pending</p>
        <p className="text-body text-fg-2">
          {`dipper.env pins ${dipper.pinned}, while ${dipper.running} is still running.`}
        </p>
      </div>
    );
  }
  if (isAllUpToDate(dipper, connectors)) {
    return (
      <div
        role="status"
        className="flex flex-col gap-1 rounded-card border border-good/20 bg-good-bg/60 px-5 py-3.5 text-foreground"
      >
        <p className="text-body font-semibold text-good">Up to date</p>
        <p className="text-body text-fg-2">This workspace is running the latest releases.</p>
      </div>
    );
  }
  return null;
}

function FreshnessNote({ stack }: { readonly stack: StackInfo }): ReactNode {
  if (stack.source === "github" && stack.checkedAt !== undefined) {
    const timezone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return (
      <span className="text-caption text-fg-3">
        {`Checked ${sinceText(stack.checkedAt, new Date(), timezone)}`}
      </span>
    );
  }
  if (stack.source === "local") {
    return <span className="text-caption text-fg-3">From local release notes</span>;
  }
  return null;
}

const unreleasedText = (current: string, unreleased: string | undefined): string | undefined =>
  isNightly(current) && unreleased !== undefined && unreleased !== "" ? unreleased : undefined;

function VersionsSection({
  stack,
  restartPending,
}: {
  readonly stack: StackInfo;
  readonly restartPending: boolean;
}): ReactNode {
  const { dipper, connectors } = stack;
  return (
    <Section title="Versions" aside={<FreshnessNote stack={stack} />}>
      <Rows>
        <Row label="Dipper" hint="Web app and server.">
          <span className="font-semibold text-foreground tabular-nums">{dipper.running}</span>
          <VersionChip state={{ ...dipper, current: dipper.running }} />
          {restartPending && dipper.pinned !== undefined ? (
            <StatusChip tone="bg-warning-bg text-warning">
              {`Pinned to ${dipper.pinned} · Restart pending`}
            </StatusChip>
          ) : null}
        </Row>
        {connectors === undefined ? null : (
          <Row label="Dipper Connectors" hint="Pinned version of the standard connector library.">
            <span className="font-semibold text-foreground tabular-nums">{connectors.pinned}</span>
            <VersionChip state={{ ...connectors, current: connectors.pinned }} />
          </Row>
        )}
      </Rows>
    </Section>
  );
}

function UnreleasedSections({ stack }: { readonly stack: StackInfo }): ReactNode {
  const dipperNotes = unreleasedText(stack.dipper.running, stack.dipper.unreleased);
  const connectorsNotes =
    stack.connectors === undefined
      ? undefined
      : unreleasedText(stack.connectors.pinned, stack.connectors.unreleased);
  return (
    <>
      {dipperNotes === undefined ? null : (
        <UnreleasedSection
          title="Unreleased Dipper changes"
          latest={stack.dipper.latest}
          notes={dipperNotes}
        />
      )}
      {connectorsNotes === undefined ? null : (
        <UnreleasedSection
          title="Unreleased Dipper Connectors changes"
          latest={stack.connectors?.latest}
          notes={connectorsNotes}
        />
      )}
    </>
  );
}

function StackDetails({ stack }: { readonly stack: StackInfo }): ReactNode {
  const { dipper, connectors } = stack;
  const dipperNewer = dipper.newer?.toReversed() ?? [];
  const connectorsNewer = connectors?.newer?.toReversed() ?? [];
  const restartPending = hasRestartPending(dipper);
  const actionItems = [
    ...collectActionItems("Dipper", dipperNewer),
    ...collectActionItems("Connectors", connectorsNewer),
  ];

  return (
    <>
      <UpdateBanner dipper={dipper} connectors={connectors} restartPending={restartPending} />
      <VersionsSection stack={stack} restartPending={restartPending} />
      <ActionItemsSection items={actionItems} />
      <MissingReleasesSection title="Missing Dipper changes" releases={dipperNewer} />
      <MissingReleasesSection
        title="Missing Dipper Connectors changes"
        releases={connectorsNewer}
      />
      <UnreleasedSections stack={stack} />
    </>
  );
}

export function StackSection({ api }: { readonly api: StackApi }): ReactNode {
  const [refreshCount, setRefreshCount] = useState(0);
  const [checking, setChecking] = useState(false);
  const load = useLoad(
    useCallback(async () => {
      try {
        return await api.getStack(refreshCount > 0);
      } finally {
        setChecking(false);
      }
    }, [api, refreshCount]),
  );
  const intro =
    load.state === "loaded" && load.value.connectors === undefined
      ? "Dipper version and available updates for this workspace."
      : "Versions and available updates for this workspace.";
  const checkNow = (): void => {
    setChecking(true);
    setRefreshCount((count) => count + 1);
  };
  return (
    <SettingsPanel
      title="Stack"
      intro={intro}
      action={
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={checkNow}
          disabled={checking || load.state === "loading"}
        >
          <RefreshCw aria-hidden="true" className={`size-3.5 ${checking ? "animate-spin" : ""}`} />
          {checking ? "Checking…" : "Check for updates"}
        </Button>
      }
    >
      <Loaded load={load}>{(stack) => <StackDetails stack={stack} />}</Loaded>
    </SettingsPanel>
  );
}
