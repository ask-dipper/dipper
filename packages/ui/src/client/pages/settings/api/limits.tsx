// What the workspace and each person may spend on AI models in a month
// (concept/models-and-usage.md#caps), over what has been spent so far.
import type { UsageStatus } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { counted } from "../../../data/format.ts";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { Link } from "../../../navigation/router.tsx";
import { Loaded } from "../../../states/loaded.tsx";
import { LINK, Section } from "../parts.tsx";
import { usd } from "./amounts.ts";
import type { Fresh } from "./fresh.ts";
import { LoadingRows } from "./loading.tsx";
import { LimitField } from "./limit-field.tsx";
import type { ApiSettingsApi, PartProps } from "./page-state.ts";

export function LimitsSection({
  api,
  usage,
  toast,
}: Pick<PartProps, "toast"> & {
  readonly api: Pick<ApiSettingsApi, "setUsageLimits">;
  readonly usage: Fresh<UsageStatus>;
}): ReactNode {
  return (
    <Section
      title="Spending limits"
      aside={
        <Link href="/settings/usage" className={cn(LINK, "text-[13px]")}>
          See who spent what
        </Link>
      }
    >
      <Loaded load={usage.load} skeleton={<LoadingRows count={3} />}>
        {(status) => (
          <>
            <div className="px-5 py-4">
              <Meter status={status} />
            </div>
            <WorkspaceLimit
              status={status}
              onSave={async (workspaceUsd) => {
                usage.keep(await api.setUsageLimits({ workspaceUsd }));
                toast("Workspace limit saved.", { success: true });
              }}
            />
            <PersonLimit
              status={status}
              onSave={async (personUsd) => {
                usage.keep(await api.setUsageLimits({ personUsd }));
                toast("Limit for each person saved.", { success: true });
              }}
            />
          </>
        )}
      </Loaded>
    </Section>
  );
}

interface OneLimitProps {
  readonly status: UsageStatus;
  readonly onSave: (amount: number | null) => Promise<void>;
}

function WorkspaceLimit({ status, onSave }: OneLimitProps): ReactNode {
  return (
    <Limit
      id="workspace-limit"
      label="Workspace"
      hint="Everyone together"
      amount={status.ceilingUsd}
      says={
        status.ceilingUsd === null
          ? "Dipper keeps answering, whatever it costs."
          : "At this amount, Dipper stops answering everyone until next month."
      }
      warn={(amount) => workspaceWarning(amount, status.spentUsd)}
      onSave={onSave}
    />
  );
}

function personSays({ perPersonUsd, ceilingUsd }: UsageStatus): string {
  if (perPersonUsd !== null) {
    return "Someone who reaches it waits until next month, or until you raise it.";
  }
  return ceilingUsd === null
    ? "No limit on what one person spends."
    : "One person can spend up to the workspace’s limit.";
}

function PersonLimit({ status, onSave }: OneLimitProps): ReactNode {
  return (
    <Limit
      label="Each person"
      hint="Unless they have their own"
      amount={status.perPersonUsd}
      says={
        <>
          {personSays(status)} <OwnLimits status={status} />
        </>
      }
      warn={(amount) => personWarning(amount, status)}
      onSave={onSave}
    />
  );
}

/** Whom a limit for each person stops right away: those over it with no limit of their own. */
function personWarning(amount: number | null, { people = [] }: UsageStatus): string | undefined {
  if (amount === null) {
    return undefined;
  }
  if (amount === 0) {
    return "With $0 they can’t use AI at all.";
  }
  const over = people.filter(
    ({ listed, ownLimit, costUsd }) => listed && !ownLimit && costUsd >= amount,
  ).length;
  return over === 0
    ? undefined
    : `${counted(over, "person has", "people have")} already spent that, so Dipper won’t answer them this month.`;
}

/** What a workspace limit does right away. */
function workspaceWarning(amount: number | null, spent: number): string | undefined {
  if (amount === null || amount > spent) {
    return undefined;
  }
  return amount === 0
    ? "With $0 nobody can use AI."
    : `${usd(spent)} is already spent, so this stops Dipper now.`;
}

function OwnLimits({ status }: { readonly status: UsageStatus }): ReactNode {
  const own = (status.people ?? []).filter(({ ownLimit }) => ownLimit).length;
  return (
    <Link href="/settings/usage" className={cn(LINK, "whitespace-nowrap")}>
      {own === 0
        ? "Set a limit for one person"
        : `${counted(own, "person has", "people have")} a limit of their own`}
    </Link>
  );
}

interface LimitProps {
  readonly id?: string;
  readonly label: string;
  readonly hint: string;
  readonly amount: number | null;
  readonly says: ReactNode;
  readonly warn: (amount: number | null) => string | undefined;
  readonly onSave: (amount: number | null) => Promise<void>;
}

function Limit({ id, label, hint, amount, says, warn, onSave }: LimitProps): ReactNode {
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-2.5 border-t px-5 py-4">
      <div className="flex w-44 shrink-0 flex-col gap-0.5 pt-1">
        <span className="text-[13.5px] font-medium text-foreground">{label}</span>
        <span className="text-[12.5px] text-pretty text-fg-3">{hint}</span>
      </div>
      <div className="flex min-w-0 grow basis-72 flex-col gap-1.5">
        <LimitField
          {...(id === undefined ? {} : { id })}
          label={`${label} limit, dollars a month`}
          amount={amount}
          blank="No limit"
          says={says}
          warn={warn}
          onSave={onSave}
        />
      </div>
    </div>
  );
}

const MONTH = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });

interface Along {
  /** How much of the limit is spent, from 0 to 1. */
  readonly share: number;
  readonly bar: string;
  readonly tone: string;
  readonly says?: string;
}

/** How far along the limit the spend is, once there is a limit. */
function along({ spentUsd, ceilingUsd }: UsageStatus): Along | undefined {
  if (ceilingUsd === null) {
    return undefined;
  }
  if (spentUsd >= ceilingUsd) {
    const says = "Limit reached, so Dipper isn’t answering";
    return { share: 1, bar: "bg-bad", tone: "text-bad", says };
  }
  const share = spentUsd / ceilingUsd;
  return share < NEAR
    ? { share, bar: "bg-water-deep", tone: "" }
    : { share, bar: "bg-warning", tone: "text-warning", says: "Close to the limit" };
}

const NEAR = 0.8;

/** The month's spend, and how far along the limit it is. */
export function Meter({ status }: { readonly status: UsageStatus }): ReactNode {
  const { month, spentUsd, ceilingUsd } = status;
  const now = along(status);
  return (
    <div className="flex flex-col gap-2">
      <p className="flex flex-wrap items-baseline justify-between gap-x-4 text-[13.5px] text-fg-2 tabular-nums">
        <span>
          <span className="font-semibold text-foreground">{usd(spentUsd)}</span>
          {ceilingUsd === null ? "" : ` of ${usd(ceilingUsd)}`} spent in{" "}
          {MONTH.format(new Date(`${month}-01T00:00:00Z`))}
        </span>
        {now?.says === undefined ? null : (
          <span className={cn("font-medium", now.tone)}>{now.says}</span>
        )}
      </p>
      {now === undefined ? null : <Bar {...now} />}
    </div>
  );
}

function Bar({ share, bar }: Along): ReactNode {
  return (
    <div
      role="meter"
      aria-label="Spent of the workspace limit"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(share * 100)}
      className="h-1.5 overflow-hidden rounded-full bg-border"
    >
      <div
        className={cn("h-full rounded-full transition-[width] motion-reduce:transition-none", bar)}
        style={{ width: `${String(share * 100)}%` }}
      />
    </div>
  );
}
