// Custom app sections inside Review (concept/custom-apps.md): automated checks, capability diff,
// additive table migrations, and changed package files.
import type { CapabilityListDiff, CustomCheckItem, CustomReview } from "@dipper/core/browser";
import { AlertTriangleIcon, CheckCircle2Icon, XCircleIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Tag } from "../components/tag.tsx";

const HEADING = "text-[12.5px] font-semibold tracking-tight text-fg-2";

export function CheckIcon({ status }: { readonly status: CustomCheckItem["status"] }): ReactNode {
  if (status === "pass") {
    return <CheckCircle2Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-good" />;
  }
  if (status === "warn") {
    return <AlertTriangleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />;
  }
  return <XCircleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />;
}

function ChecksSection({ checks }: { readonly checks: readonly CustomCheckItem[] }): ReactNode {
  return (
    <section aria-label="Automated checks" className="flex flex-col gap-2">
      <h3 className={HEADING}>Automated checks</h3>
      <ul className="flex flex-col gap-1.5 rounded-card border p-3">
        {checks.map((check) => (
          <li key={check.name} className="flex items-start gap-2 text-[13px]">
            <CheckIcon status={check.status} />
            <div className="min-w-0 flex-1">
              <span className="font-medium text-foreground">{check.name}: </span>
              <span className="text-fg-2">{check.detail}</span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface CapRowProps {
  readonly label: string;
  readonly diff: CapabilityListDiff;
}

function CapabilityListRow({ label, diff }: CapRowProps): ReactNode {
  const empty = diff.added.length === 0 && diff.removed.length === 0 && diff.unchanged.length === 0;
  if (empty) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
      <span className="w-24 shrink-0 font-medium text-fg-2">{label}</span>
      {diff.added.map((item) => (
        <Tag key={`add-${item}`} tone="accent">
          + {item}
        </Tag>
      ))}
      {diff.removed.map((item) => (
        <Tag key={`rem-${item}`} tone="plain">
          - {item}
        </Tag>
      ))}
      {diff.unchanged.map((item) => (
        <Tag key={`keep-${item}`} tone="plain">
          {item}
        </Tag>
      ))}
    </div>
  );
}

function isCapabilitiesEmpty(capabilities: CustomReview["capabilities"]): boolean {
  return (
    !capabilities.hasChanges &&
    capabilities.datasets.unchanged.length === 0 &&
    capabilities.queries.unchanged.length === 0 &&
    capabilities.tables.unchanged.length === 0 &&
    capabilities.functions.unchanged.length === 0 &&
    capabilities.actions.unchanged.length === 0
  );
}

function CapabilityDiffSection({ review }: { readonly review: CustomReview }): ReactNode {
  const { capabilities } = review;
  return (
    <section aria-label="Capability changes" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className={HEADING}>Declared capabilities</h3>
        {capabilities.hasAdditions ? <Tag tone="accent">New permissions requested</Tag> : null}
      </div>
      <div className="flex flex-col gap-2 rounded-card border p-3">
        {isCapabilitiesEmpty(capabilities) ? (
          <p className="text-[13px] text-fg-3">No extra data, storage, Python, or action grants.</p>
        ) : (
          <>
            <CapabilityListRow label="Datasets" diff={capabilities.datasets} />
            <CapabilityListRow label="Queries" diff={capabilities.queries} />
            <CapabilityListRow label="Tables" diff={capabilities.tables} />
            <CapabilityListRow label="Python" diff={capabilities.functions} />
            <CapabilityListRow label="Actions" diff={capabilities.actions} />
            {capabilities.preferences !== "unchanged" ? (
              <div className="flex items-center gap-1.5 text-[12.5px]">
                <span className="w-24 shrink-0 font-medium text-fg-2">Preferences</span>
                <Tag tone={capabilities.preferences === "added" ? "accent" : "plain"}>
                  {capabilities.preferences === "added"
                    ? "+ personal preferences"
                    : "- personal preferences"}
                </Tag>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}

function MigrationsSection({ review }: { readonly review: CustomReview }): ReactNode {
  const { migrations } = review;
  if (migrations.changes.length === 0 && migrations.problems.length === 0) {
    return null;
  }
  return (
    <section aria-label="Table migrations" className="flex flex-col gap-2">
      <h3 className={HEADING}>Table migrations</h3>
      <ul className="flex flex-col gap-1 rounded-card border p-3 text-[13px]">
        {migrations.changes.map((change) => (
          <li key={`${change.kind}:${change.table}:${change.column ?? ""}`} className="text-fg-2">
            <span className="font-mono text-[12px] text-foreground">
              {change.column === undefined ? change.table : `${change.table}.${change.column}`}
            </span>{" "}
            — {change.detail}
          </li>
        ))}
      </ul>
    </section>
  );
}

function FilesSection({ review }: { readonly review: CustomReview }): ReactNode {
  const changed = review.files.filter((file) => file.status !== "unchanged");
  if (changed.length === 0) {
    return null;
  }
  return (
    <section aria-label="Changed files" className="flex flex-col gap-2">
      <h3 className={HEADING}>Package files</h3>
      <ul className="flex flex-col divide-y rounded-card border">
        {changed.map((file) => (
          <li
            key={file.path}
            className="flex items-center justify-between gap-2 px-3 py-1.5 text-[12.5px]"
          >
            <span className="truncate font-mono text-foreground">{file.path}</span>
            <Tag tone="plain">{file.status}</Tag>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function CustomReviewSection({ review }: { readonly review: CustomReview }): ReactNode {
  return (
    <div className="flex flex-col gap-4">
      <ChecksSection checks={review.checks} />
      <CapabilityDiffSection review={review} />
      <MigrationsSection review={review} />
      <FilesSection review={review} />
    </div>
  );
}
