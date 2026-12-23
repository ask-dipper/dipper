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
  onHost,
  toast,
}: Pick<PartProps, "toast"> & {
  readonly api: Pick<ApiSettingsApi, "setUsageLimits">;
  readonly usage: Fresh<UsageStatus>;
  /** A model in use runs on the host's key. */
  readonly onHost: boolean;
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
            {status.host === null ? null : <HostLimit host={status.host} onHost={onHost} />}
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

type Host = NonNullable<UsageStatus["host"]>;

/** What the host's keys cost, against the limit only the host sets. */
function HostLimit({ host, onHost }: { readonly host: Host; readonly onHost: boolean }): ReactNode {
  const now = along(host.spentUsd, host.limitUsd);
  return (
    <LimitRow {...hostWords(host)}>
      <p className="flex flex-wrap items-baseline justify-between gap-x-4 pt-1 text-[13.5px]">
        <HostSpend host={host} />
        {host.used ? (
          <span className="text-fg-2">
            <span className="font-medium text-bad">Used up.</span>
            {onHost ? " Add your own key to keep going." : ""}
          </span>
        ) : null}
      </p>
      {now === undefined ? null : <Bar label="Spent of your host’s limit" {...now} />}
    </LimitRow>
  );
}

/** What the row about the host's keys is called, here and on the Usage page. */
export const hostWords = ({
  limitUsd,
}: Host): { readonly label: string; readonly hint: string } => ({
  label: "On your host’s keys",
  hint: limitUsd === null ? "This month" : "Limit set by your host",
});

/** $12.40 of $50.00, or just the amount without a limit. */
export function HostSpend({ host: { spentUsd, limitUsd } }: { readonly host: Host }): ReactNode {
  return (
    <span className="text-fg-2 tabular-nums">
      <span className="font-medium text-foreground">{usd(spentUsd)}</span>
      {limitUsd === null ? "" : ` of ${usd(limitUsd)}`}
    </span>
  );
}

const NO_RAISE = "You can’t raise it again without your own key.";

/** What the workspace's limit does, and who can change it. */
function workspaceSays({ ceilingUsd, canRaiseWorkspace, host }: UsageStatus): string {
  if (ceilingUsd === null) {
    return host === null || host.limitUsd === null
      ? "Dipper keeps answering, whatever it costs."
      : "No workspace limit. Your host’s limit still applies.";
  }
  return canRaiseWorkspace
    ? "At this amount, Dipper stops answering everyone until next month."
    : "You can lower this. Only your host can raise it while Dipper runs on their key.";
}

/** Why an amount can't be saved: it is over a limit that only the host can raise. */
function onlyHost(
  amount: number | null,
  { ceilingUsd, canRaiseWorkspace }: UsageStatus,
): string | undefined {
  const raises = ceilingUsd !== null && (amount === null || amount > ceilingUsd);
  return canRaiseWorkspace || !raises
    ? undefined
    : "Only your host can raise this. Add your own key to raise it yourself.";
}

function WorkspaceLimit({ status, onSave }: OneLimitProps): ReactNode {
  return (
    <Limit
      id="workspace-limit"
      label="Workspace"
      hint="Everyone together"
      amount={status.ceilingUsd}
      says={workspaceSays(status)}
      refuse={(amount) => onlyHost(amount, status)}
      warn={(amount) =>
        [workspaceWarning(amount, status.spentUsd), status.canRaiseWorkspace ? undefined : NO_RAISE]
          .filter((each) => each !== undefined)
          .join(" ") || undefined
      }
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
  readonly refuse?: (amount: number | null) => string | undefined;
  readonly onSave: (amount: number | null) => Promise<void>;
}

function Limit({ label, hint, ...field }: LimitProps): ReactNode {
  return (
    <LimitRow label={label} hint={hint}>
      <LimitField label={`${label} limit, dollars a month`} blank="No limit" {...field} />
    </LimitRow>
  );
}

/** One limit: what it is, beside what it allows. */
function LimitRow({
  label,
  hint,
  children,
}: {
  readonly label: string;
  readonly hint: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-2.5 border-t px-5 py-4">
      <div className="flex w-44 shrink-0 flex-col gap-0.5 pt-1">
        <span className="text-[13.5px] font-medium text-foreground">{label}</span>
        <span className="text-[12.5px] text-pretty text-fg-3">{hint}</span>
      </div>
      <div className="flex min-w-0 grow basis-72 flex-col gap-1.5">{children}</div>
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

/** How far along a limit the spend is, once there is a limit. */
function along(spentUsd: number, limitUsd: number | null): Along | undefined {
  if (limitUsd === null) {
    return undefined;
  }
  if (spentUsd >= limitUsd) {
    const says = "Limit reached, so Dipper isn’t answering";
    return { share: 1, bar: "bg-bad", tone: "text-bad", says };
  }
  const share = spentUsd / limitUsd;
  return share < NEAR
    ? { share, bar: "bg-water-deep", tone: "" }
    : { share, bar: "bg-warning", tone: "text-warning", says: "Close to the limit" };
}

const NEAR = 0.8;

/** The month's spend, and how far along the limit it is. */
export function Meter({ status }: { readonly status: UsageStatus }): ReactNode {
  const { month, spentUsd, ceilingUsd } = status;
  const now = along(spentUsd, ceilingUsd);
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
      {now === undefined ? null : <Bar label="Spent of the workspace limit" {...now} />}
    </div>
  );
}

function Bar({ label, share, bar }: Along & { readonly label: string }): ReactNode {
  return (
    <div
      role="meter"
      aria-label={label}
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
