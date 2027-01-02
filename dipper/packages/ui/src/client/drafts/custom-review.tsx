// Custom app sections inside Review (concept/custom-apps.md): automated checks, capability diff,
// additive table migrations, and changed package files.
import type { CapabilityListDiff, CustomCheckItem, CustomReview } from "@dipper/core/browser";
import { AlertTriangleIcon, CheckCircle2Icon, XCircleIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { Tag } from "../components/tag.tsx";
import { useWording } from "../wording/level.tsx";
import { CUSTOM_APP } from "../wording/custom-app.ts";

const HEADING = "text-caption font-semibold tracking-tight text-fg-2";

const CHECK_ICONS: Readonly<
  Record<CustomCheckItem["status"], { readonly icon: LucideIcon; readonly tone: string }>
> = {
  pass: { icon: CheckCircle2Icon, tone: "text-good" },
  warn: { icon: AlertTriangleIcon, tone: "text-warning" },
  fail: { icon: XCircleIcon, tone: "text-destructive" },
};

export function CheckIcon({ status }: { readonly status: CustomCheckItem["status"] }): ReactNode {
  const { icon: Icon, tone } = CHECK_ICONS[status];
  return <Icon aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", tone)} />;
}

function ChecksSection({ checks }: { readonly checks: readonly CustomCheckItem[] }): ReactNode {
  const say = useWording(CUSTOM_APP);
  return (
    <section aria-label={say("checks")} className="flex flex-col gap-2">
      <h3 className={HEADING}>{say("checks")}</h3>
      <ul className="flex flex-col gap-1.5 rounded-card border p-3">
        {checks.map((check) => (
          <li key={check.name} className="flex items-start gap-2 text-label">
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
    <div className="flex flex-wrap items-center gap-1.5 text-caption">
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

const CAPABILITIES = ["datasets", "queries", "tables", "functions", "actions"] as const;

function CapabilityDiffSection({ review }: { readonly review: CustomReview }): ReactNode {
  const say = useWording(CUSTOM_APP);
  const { capabilities } = review;
  const empty =
    !capabilities.hasChanges &&
    CAPABILITIES.every((key) => capabilities[key].unchanged.length === 0);
  return (
    <section aria-label={say("capabilityChanges")} className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className={HEADING}>{say("capabilities")}</h3>
        {capabilities.hasAdditions ? <Tag tone="accent">{say("newAccess")}</Tag> : null}
      </div>
      <div className="flex flex-col gap-2 rounded-card border p-3">
        {empty ? (
          <p className="text-label text-fg-3">{say("noCapabilities")}</p>
        ) : (
          <>
            {CAPABILITIES.map((key) => (
              <CapabilityListRow key={key} label={say(key)} diff={capabilities[key]} />
            ))}
            {capabilities.preferences !== "unchanged" ? (
              <div className="flex items-center gap-1.5 text-caption">
                <span className="w-24 shrink-0 font-medium text-fg-2">{say("preferences")}</span>
                <Tag tone={capabilities.preferences === "added" ? "accent" : "plain"}>
                  {capabilities.preferences === "added"
                    ? say("preferencesAdded")
                    : say("preferencesRemoved")}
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
  const say = useWording(CUSTOM_APP);
  const { changes } = review.migrations;
  // What a publish refuses in the tables is with the draft's other problems.
  if (changes.length === 0) {
    return null;
  }
  return (
    <section aria-label={say("migrations")} className="flex flex-col gap-2">
      <h3 className={HEADING}>{say("migrations")}</h3>
      <ul className="flex flex-col gap-1 rounded-card border p-3 text-label">
        {changes.map((change) => (
          <li key={`${change.kind}:${change.table}:${change.column ?? ""}`} className="text-fg-2">
            <span className="font-mono text-caption text-foreground">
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
  const say = useWording(CUSTOM_APP);
  const changed = review.files.filter((file) => file.status !== "unchanged");
  if (changed.length === 0) {
    return null;
  }
  return (
    <section aria-label="Changed files" className="flex flex-col gap-2">
      <h3 className={HEADING}>{say("files")}</h3>
      <ul className="flex flex-col divide-y rounded-card border">
        {changed.map((file) => (
          <li
            key={file.path}
            className="flex items-center justify-between gap-2 px-3 py-1.5 text-caption"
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
