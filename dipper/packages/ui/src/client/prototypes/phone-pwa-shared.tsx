// Shared building blocks for the Phone PWA Storybook prototypes.
// Uses Dipper's --theme-* tokens, Bird mark, Sparkline, and StatusChip so both directions feel
// native to Dipper in light and dark mode.
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bell,
  Check,
  ChevronRight,
  MessageSquare,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { useState, type ReactNode, type SyntheticEvent } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { Bird } from "../brand/bird.tsx";
import { Sparkline } from "../components/sparkline.tsx";
import { StatusChip } from "../components/status-chip.tsx";
import {
  PERIOD_LABELS,
  PHONE_SKILLS,
  type ChatTurn,
  type PeriodKey,
  type PhoneInboxItem,
  type PhoneMetric,
  type PhoneSkill,
} from "./phone-pwa-data.ts";

export type ApprovalState = "pending" | "approved" | "declined";

/** A 384px phone frame centered on the Storybook canvas. */
export function PhoneFrame({
  label,
  subtitle,
  children,
}: {
  readonly label: string;
  readonly subtitle: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="flex flex-col items-center gap-3">
      <div className="text-center">
        <p className="text-label font-semibold text-foreground">{label}</p>
        <p className="text-caption text-fg-2">{subtitle}</p>
      </div>
      <div className="flex h-192 w-96 flex-col overflow-hidden rounded-card bg-background shadow-panel ring-1 ring-border">
        {/* Lightweight iOS status bar */}
        <div className="flex shrink-0 items-center justify-between bg-card px-5 pt-2.5 pb-1 text-badge font-semibold text-foreground tabular-nums">
          <span>9:41</span>
          <div className="h-4 w-20 rounded-full bg-sunken" aria-hidden="true" />
          <span className="text-fg-2">5G</span>
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
      </div>
    </div>
  );
}

/** Segmented 7 days / 30 days control (completed days, matching Home mirror). */
export function PeriodPills({
  period,
  onChange,
}: {
  readonly period: PeriodKey;
  readonly onChange: (next: PeriodKey) => void;
}): ReactNode {
  const keys: readonly PeriodKey[] = ["7d", "30d"];
  return (
    <div
      role="group"
      aria-label="Date range"
      className="inline-flex rounded-control bg-sunken p-0.5"
    >
      {keys.map((key) => {
        const active = key === period;
        return (
          <button
            key={key}
            type="button"
            onClick={() => {
              onChange(key);
            }}
            className={cn(
              "rounded-md px-2.5 py-1 text-caption font-medium transition-colors",
              active
                ? "bg-card text-foreground shadow-card"
                : "text-fg-2 hover:text-foreground",
            )}
          >
            {PERIOD_LABELS[key]}
          </button>
        );
      })}
    </div>
  );
}

/** Good/bad/neutral delta pill with arrow (never color alone). */
export function DeltaBadge({
  delta,
  direction,
  sentiment,
}: {
  readonly delta: string;
  readonly direction: "up" | "down";
  readonly sentiment: "good" | "bad" | "neutral";
}): ReactNode {
  const tone =
    sentiment === "good"
      ? "bg-good-bg text-good"
      : sentiment === "bad"
        ? "bg-bad-bg text-bad"
        : "bg-neutral-bg text-neutral";
  const Icon = direction === "up" ? ArrowUp : ArrowDown;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-badge font-semibold tabular-nums",
        tone,
      )}
    >
      <Icon className="size-3" aria-hidden="true" />
      {delta}
    </span>
  );
}

/** Compact KPI card for Option 1's horizontal strip. */
export function CompactMetricCard({
  metric,
  period,
  selected,
  onSelect,
}: {
  readonly metric: PhoneMetric;
  readonly period: PeriodKey;
  readonly selected: boolean;
  readonly onSelect: () => void;
}): ReactNode {
  const data = metric.byPeriod[period];
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "flex w-40 shrink-0 flex-col justify-between gap-2 rounded-card bg-card p-3 text-left shadow-card transition-colors",
        selected ? "ring-2 ring-brand" : "hover:bg-hover",
      )}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="truncate text-caption font-medium text-fg-2">{metric.title}</span>
        <DeltaBadge delta={data.delta} direction={data.direction} sentiment={data.sentiment} />
      </div>
      <div className="text-headline font-bold tracking-tight text-foreground tabular-nums">
        {data.value}
      </div>
      <Sparkline current={data.current} previous={data.previous} className="h-7" />
    </button>
  );
}

/** Expandable KPI detail drawer (shown inline when tapping a KPI). */
export function MetricWhyStrip({
  metric,
  period,
  onAskWhy,
  onClose,
}: {
  readonly metric: PhoneMetric;
  readonly period: PeriodKey;
  readonly onAskWhy: () => void;
  readonly onClose: () => void;
}): ReactNode {
  const data = metric.byPeriod[period];
  return (
    <div className="flex flex-col gap-2.5 rounded-card bg-card p-3.5 shadow-card">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-label font-semibold text-foreground">{metric.title}</p>
          <p className="text-caption text-fg-2">
            {data.value} · {data.comparison}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close metric details"
          className="rounded-md p-1 text-fg-3 hover:bg-hover hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>
      <div className="divide-y divide-line-faint">
        {data.whyBreakdown.map((row) => (
          <div
            key={row.label}
            className="flex items-center justify-between py-1.5 text-caption tabular-nums"
          >
            <span className="text-fg-2">{row.label}</span>
            <span className="flex items-center gap-2 font-medium text-foreground">
              <span>{row.value}</span>
              <span className="text-fg-3">{row.change}</span>
            </span>
          </div>
        ))}
      </div>
      <button
        type="button"
        onClick={onAskWhy}
        className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-sunken px-3 text-caption font-medium text-foreground hover:bg-hover"
      >
        <Sparkles className="size-3.5 text-brand-strong" aria-hidden="true" />
        Ask Dipper why {metric.title.toLowerCase()} moved
      </button>
    </div>
  );
}

/** Inline Approval Card with One Ink Rule (Allow is primary; Decline & Details are secondary). */
export function ApprovalCard({
  item,
  state,
  onAllow,
  onDecline,
  onDiscuss,
}: {
  readonly item: PhoneInboxItem;
  readonly state: ApprovalState;
  readonly onAllow: () => void;
  readonly onDecline: () => void;
  readonly onDiscuss: () => void;
}): ReactNode {
  const [showDetails, setShowDetails] = useState(false);

  return (
    <div className="flex flex-col gap-2.5 rounded-card bg-card p-3.5 shadow-card">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <StatusChip
            tone={
              state === "approved"
                ? "bg-good-bg text-good"
                : state === "declined"
                  ? "bg-neutral-bg text-neutral"
                  : "bg-warning-bg text-warning"
            }
          >
            {state === "approved"
              ? "Approved"
              : state === "declined"
                ? "Declined"
                : "Needs approval"}
          </StatusChip>
          <span className="text-caption text-fg-3 tabular-nums">{item.when}</span>
        </div>
        <ShieldCheck className="size-4 shrink-0 text-fg-3" aria-hidden="true" />
      </div>

      <div>
        <p className="text-body font-semibold text-foreground">{item.title}</p>
        <p className="mt-0.5 text-caption text-fg-2">{item.summary}</p>
      </div>

      {showDetails ? (
        <div className="rounded-md bg-sunken p-2.5 text-caption text-fg-2">
          <p className="font-medium text-foreground">
            {item.command} · {item.commandTarget}
          </p>
          <p className="mt-1">{item.impact}</p>
        </div>
      ) : null}

      {state === "pending" ? (
        <div className="flex items-center gap-2 pt-0.5">
          <button
            type="button"
            onClick={onAllow}
            className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-label font-medium text-primary-foreground hover:opacity-90"
          >
            <Check className="size-3.5" aria-hidden="true" />
            Allow
          </button>
          <button
            type="button"
            onClick={onDecline}
            className="inline-flex h-8 items-center justify-center rounded-md border border-border bg-card px-3 text-label font-medium text-foreground hover:bg-hover"
          >
            Decline
          </button>
          <button
            type="button"
            onClick={() => {
              setShowDetails((prev) => !prev);
            }}
            className="inline-flex h-8 items-center justify-center rounded-md px-2 text-caption font-medium text-fg-2 hover:bg-hover hover:text-foreground"
          >
            {showDetails ? "Hide" : "Details"}
          </button>
        </div>
      ) : (
        <div className="flex items-center justify-between pt-0.5 text-caption text-fg-2">
          <span>
            {state === "approved"
              ? "Run started · tracking in Data health"
              : "Declined · Priya was notified"}
          </span>
          <button
            type="button"
            onClick={onDiscuss}
            className="font-medium text-brand-strong hover:underline"
          >
            Discuss
          </button>
        </div>
      )}
    </div>
  );
}

/** Compact row for an alert, routine question, or report in a list. */
export function InboxRow({
  item,
  onOpen,
}: {
  readonly item: PhoneInboxItem;
  readonly onOpen: () => void;
}): ReactNode {
  const chip =
    item.kind === "alert"
      ? { label: "Alert", tone: "bg-bad-bg text-bad" }
      : item.kind === "question"
        ? { label: "Question", tone: "bg-info-bg text-info" }
        : item.kind === "approval"
          ? { label: "Approval", tone: "bg-warning-bg text-warning" }
          : { label: "Report", tone: "bg-neutral-bg text-neutral" };

  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-start gap-2.5 rounded-card bg-card p-3 text-left shadow-card transition-colors hover:bg-hover"
    >
      <span
        className={cn(
          "mt-1.5 size-2 shrink-0 rounded-full",
          item.unread ? "bg-brand" : "bg-transparent",
        )}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <StatusChip tone={chip.tone}>{chip.label}</StatusChip>
          <span className="text-caption text-fg-3 tabular-nums">{item.when}</span>
        </div>
        <p className="mt-1.5 text-label font-semibold text-foreground">{item.title}</p>
        <p className="mt-0.5 line-clamp-2 text-caption text-fg-2">{item.summary}</p>
      </div>
      <ChevronRight className="mt-1 size-4 shrink-0 text-fg-3" aria-hidden="true" />
    </button>
  );
}

/** Detail view when opening an Inbox item on a phone (with back arrow). */
export function InboxDetailView({
  item,
  approvalState,
  onBack,
  onAllow,
  onDecline,
  onDiscuss,
  onMarkDone,
}: {
  readonly item: PhoneInboxItem;
  readonly approvalState: ApprovalState;
  readonly onBack: () => void;
  readonly onAllow: () => void;
  readonly onDecline: () => void;
  readonly onDiscuss: () => void;
  readonly onMarkDone: () => void;
}): ReactNode {
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <div className="flex shrink-0 items-center justify-between border-b border-border bg-card px-3 py-2.5">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-label font-medium text-fg-2 hover:bg-hover hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back
        </button>
        <button
          type="button"
          onClick={onMarkDone}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-caption font-medium text-fg-2 hover:bg-hover hover:text-foreground"
        >
          <Check className="size-3.5" aria-hidden="true" />
          Done
        </button>
      </div>

      <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
        <div className="flex items-center gap-2">
          <StatusChip
            tone={
              item.kind === "alert"
                ? "bg-bad-bg text-bad"
                : item.kind === "approval"
                  ? "bg-warning-bg text-warning"
                  : item.kind === "question"
                    ? "bg-info-bg text-info"
                    : "bg-neutral-bg text-neutral"
            }
          >
            {item.kind === "approval"
              ? "Approval request"
              : item.kind === "question"
                ? "Routine question"
                : item.kind === "alert"
                  ? "Alert"
                  : "Routine report"}
          </StatusChip>
          <span className="text-caption text-fg-3 tabular-nums">{item.when}</span>
        </div>

        <h2 className="text-title font-semibold text-foreground">{item.title}</h2>
        <p className="text-body text-fg-2">{item.detailBody}</p>

        {item.kind === "approval" ? (
          <ApprovalCard
            item={item}
            state={approvalState}
            onAllow={onAllow}
            onDecline={onDecline}
            onDiscuss={onDiscuss}
          />
        ) : (
          <div className="rounded-card bg-card p-3.5 shadow-card">
            <p className="text-caption text-fg-2">
              {item.kind === "question"
                ? "Answering resumes this routine's private conversation."
                : "Follow up privately in Dipper chat with full context from this notice."}
            </p>
            <button
              type="button"
              onClick={onDiscuss}
              className="mt-3 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-label font-medium text-primary-foreground hover:opacity-90"
            >
              <MessageSquare className="size-3.5" aria-hidden="true" />
              {item.kind === "question" ? "Reply in chat" : "Discuss privately"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** One-tap skill chips to kick off work from the phone. */
export function KickOffShelf({
  onRunSkill,
}: {
  readonly onRunSkill: (skill: PhoneSkill) => void;
}): ReactNode {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between px-0.5">
        <span className="text-caption font-semibold text-fg-2">Kick something off</span>
        <span className="text-badge text-fg-3">Skills</span>
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {PHONE_SKILLS.map((skill) => (
          <button
            key={skill.id}
            type="button"
            onClick={() => {
              onRunSkill(skill);
            }}
            className="flex shrink-0 items-center gap-1.5 rounded-control border border-border bg-card px-3 py-2 text-left text-caption font-medium text-foreground transition-colors hover:bg-hover"
          >
            <Sparkles className="size-3.5 text-brand-strong" aria-hidden="true" />
            <span>{skill.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Full-screen mobile chat surface with Dipper's bubble wash, answer cards, and skill starters. */
export function MobileChatView({
  turns,
  onSend,
  onRunSkill,
  onBack,
  title = "Ask Dipper",
}: {
  readonly turns: readonly ChatTurn[];
  readonly onSend: (text: string) => void;
  readonly onRunSkill: (skill: PhoneSkill) => void;
  readonly onBack?: () => void;
  readonly title?: string;
}): ReactNode {
  const [draft, setDraft] = useState("");

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmed = draft.trim();
    if (trimmed === "") {
      return;
    }
    onSend(trimmed);
    setDraft("");
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-border bg-card px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          {onBack !== undefined ? (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to briefing"
              className="rounded-md p-1 text-fg-2 hover:bg-hover hover:text-foreground"
            >
              <ArrowLeft className="size-4" />
            </button>
          ) : (
            <Bird size={24} />
          )}
          <div>
            <p className="text-label font-semibold text-foreground">{title}</p>
            <p className="text-badge text-fg-3">Acme · governed metrics</p>
          </div>
        </div>
        <span className="rounded-full bg-sunken px-2 py-0.5 text-badge text-fg-2">Recent</span>
      </div>

      {/* Messages */}
      <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-3.5">
        {turns.map((turn) =>
          turn.role === "user" ? (
            <div key={turn.id} className="flex justify-end">
              <div className="max-w-72 rounded-card bg-bubble px-3.5 py-2.5 text-body text-foreground">
                {turn.text}
              </div>
            </div>
          ) : (
            <div key={turn.id} className="flex flex-col gap-2">
              <div className="rounded-card bg-card p-3.5 text-body text-foreground shadow-card">
                <p>{turn.text}</p>
                {turn.rows !== undefined ? (
                  <div className="mt-3 rounded-md bg-sunken p-2.5">
                    {turn.cardTitle !== undefined ? (
                      <p className="mb-1.5 text-badge font-semibold text-fg-2">{turn.cardTitle}</p>
                    ) : null}
                    <div className="divide-y divide-line-faint">
                      {turn.rows.map((row) => (
                        <div
                          key={row.label}
                          className="flex items-center justify-between py-1 text-caption tabular-nums"
                        >
                          <span className="text-fg-2">{row.label}</span>
                          <span className="flex items-center gap-2 font-medium text-foreground">
                            <span>{row.value}</span>
                            <span className="text-fg-3">{row.change}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
                {turn.asOf !== undefined ? (
                  <p className="mt-2 text-badge text-fg-3 tabular-nums">{turn.asOf}</p>
                ) : null}
              </div>
            </div>
          ),
        )}
        <div className="flex items-center gap-2 pt-1">
          <Bird size={24} blinks />
          <span className="text-caption text-fg-3">Tap a skill or ask anything</span>
        </div>
      </div>

      {/* Quick skill pills */}
      <div className="flex shrink-0 gap-1.5 overflow-x-auto border-t border-line-faint bg-card px-3 pt-2 pb-1">
        {PHONE_SKILLS.map((skill) => (
          <button
            key={skill.id}
            type="button"
            onClick={() => {
              onRunSkill(skill);
            }}
            className="shrink-0 rounded-full bg-sunken px-2.5 py-1 text-badge font-medium text-fg-2 hover:bg-hover hover:text-foreground"
          >
            {skill.command}
          </button>
        ))}
      </div>

      {/* Composer */}
      <form
        onSubmit={handleSubmit}
        className="flex shrink-0 items-center gap-2 bg-card px-3 pt-1.5 pb-3"
      >
        <input
          type="text"
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          placeholder="Ask Dipper or type /skill…"
          aria-label="Ask Dipper"
          className="h-9 min-w-0 flex-1 rounded-control border border-border bg-background px-3 text-body text-foreground placeholder:text-fg-3"
        />
        <button
          type="submit"
          aria-label="Send message"
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-control bg-primary text-primary-foreground hover:opacity-90"
        >
          <Send className="size-4" aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}

/** Small unread badge used in headers and tab bars. */
export function UnreadBadge({ count }: { readonly count: number }): ReactNode {
  if (count <= 0) {
    return null;
  }
  return (
    <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 text-badge font-semibold text-brand-foreground tabular-nums">
      {count}
    </span>
  );
}

/** Quiet empty state when "Needs you" is cleared. */
export function AllCaughtUpBanner(): ReactNode {
  return (
    <div className="flex items-center gap-2.5 rounded-card bg-card px-3.5 py-3 shadow-card">
      <Bell className="size-4 text-good" aria-hidden="true" />
      <p className="text-caption font-medium text-fg-2">
        All caught up — nothing waiting for your approval.
      </p>
    </div>
  );
}
