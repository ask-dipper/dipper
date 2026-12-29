// Storybook prototypes comparing two directions for Dipper's Phone / PWA experience:
// 1. Morning Briefing (feed-first: KPIs + Needs you + Today + floating Ask Dipper bar)
// 2. Three-Tab Companion (Pulse / Inbox / Chat with a dedicated phone-only KPI view)
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  Activity,
  ChevronRight,
  Inbox,
  LogOut,
  MessageSquare,
  Monitor,
  Pencil,
  Sparkles,
  X,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { Bird } from "../brand/bird.tsx";
import { Sparkline } from "../components/sparkline.tsx";
import {
  INITIAL_CHAT,
  INITIAL_INBOX,
  PHONE_METRICS,
  type ChatTurn,
  type PeriodKey,
  type PhoneInboxItem,
  type PhoneMetric,
  type PhoneSkill,
} from "./phone-pwa-data.ts";
import {
  AllCaughtUpBanner,
  ApprovalCard,
  CompactMetricCard,
  DeltaBadge,
  InboxDetailView,
  InboxRow,
  KickOffShelf,
  MetricWhyStrip,
  MobileChatView,
  PeriodPills,
  PhoneFrame,
  UnreadBadge,
  type ApprovalState,
} from "./phone-pwa-shared.tsx";

function usePhoneState() {
  const [period, setPeriod] = useState<PeriodKey>("7d");
  const [approvalState, setApprovalState] = useState<ApprovalState>("pending");
  const [doneIds, setDoneIds] = useState<readonly string[]>([]);
  const [readIds, setReadIds] = useState<readonly string[]>([]);
  const [chatTurns, setChatTurns] = useState<readonly ChatTurn[]>(INITIAL_CHAT);

  const visibleInbox = INITIAL_INBOX.filter((item) => !doneIds.includes(item.id)).map((item) => ({
    ...item,
    unread: item.unread && !readIds.includes(item.id),
  }));

  const unreadCount = visibleInbox.filter(
    (item) =>
      item.unread || (item.kind === "approval" && approvalState === "pending"),
  ).length;

  const markRead = (id: string): void => {
    setReadIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };

  const markDone = (id: string): void => {
    setDoneIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };

  const appendUserAndReply = (
    userText: string,
    replyText: string,
    cardTitle?: string,
    rows?: readonly { readonly label: string; readonly value: string; readonly change: string }[],
  ): void => {
    setChatTurns((prev) => [
      ...prev,
      { id: `u-${String(prev.length + 1)}`, role: "user", text: userText },
      {
        id: `a-${String(prev.length + 2)}`,
        role: "assistant",
        text: replyText,
        asOf: "As of 6:00 AM",
        ...(cardTitle === undefined ? {} : { cardTitle }),
        ...(rows === undefined ? {} : { rows }),
      },
    ]);
  };

  const askWhyMetric = (metric: PhoneMetric): void => {
    const data = metric.byPeriod[period];
    appendUserAndReply(
      `Why is ${metric.title} ${data.direction === "up" ? "up" : "down"} ${data.delta} (${data.comparison})?`,
      data.whyAnswer,
      `${metric.title} breakdown`,
      data.whyBreakdown,
    );
  };

  const runSkill = (skill: PhoneSkill): void => {
    appendUserAndReply(skill.prompt, skill.reply, skill.label, skill.replyRows);
  };

  const sendFreeform = (text: string): void => {
    appendUserAndReply(
      text,
      `Checked Acme's governed metrics for "${text}". Net revenue is $42,810 over the last 7 days (+11.4%), with MER at 3.4x.`,
    );
  };

  const discussInboxItem = (item: PhoneInboxItem): void => {
    appendUserAndReply(
      `Tell me more about "${item.title}"`,
      item.detailBody,
    );
  };

  const editPulseInChat = (): void => {
    appendUserAndReply(
      "I'd like to edit the metrics on my phone Pulse",
      "Right now your Pulse is synced with your desktop Home (Net revenue, MER, Orders, Repeat rate, AOV). Want to switch to a custom phone list, reorder them, or pick a different hero metric?",
    );
  };

  return {
    period,
    setPeriod,
    approvalState,
    setApprovalState,
    visibleInbox,
    unreadCount,
    markRead,
    markDone,
    chatTurns,
    askWhyMetric,
    runSkill,
    sendFreeform,
    discussInboxItem,
    editPulseInChat,
  };
}

/** Option 1: Feed-first Morning Briefing (single vertical stream + floating Ask Dipper bar). */
function MorningBriefingPhone(): ReactNode {
  const state = usePhoneState();
  const [selectedMetricId, setSelectedMetricId] = useState<string | null>(null);
  const [openInboxId, setOpenInboxId] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);

  const selectedMetric = PHONE_METRICS.find((m) => m.id === selectedMetricId) ?? null;
  const openInbox = state.visibleInbox.find((i) => i.id === openInboxId) ?? null;
  const approvalItem = state.visibleInbox.find((i) => i.kind === "approval") ?? null;
  const otherNeedsYou = state.visibleInbox.filter(
    (i) => i.section === "needs_you" && i.kind !== "approval",
  );
  const todayItems = state.visibleInbox.filter((i) => i.section === "today");

  const openChatWith = (action: () => void): void => {
    action();
    setOpenInboxId(null);
    setChatOpen(true);
  };

  if (chatOpen) {
    return (
      <MobileChatView
        turns={state.chatTurns}
        onSend={state.sendFreeform}
        onRunSkill={state.runSkill}
        onBack={() => {
          setChatOpen(false);
        }}
      />
    );
  }

  if (openInbox !== null) {
    return (
      <InboxDetailView
        item={openInbox}
        approvalState={state.approvalState}
        onBack={() => {
          setOpenInboxId(null);
        }}
        onAllow={() => {
          state.setApprovalState("approved");
        }}
        onDecline={() => {
          state.setApprovalState("declined");
        }}
        onDiscuss={() => {
          openChatWith(() => {
            state.discussInboxItem(openInbox);
          });
        }}
        onMarkDone={() => {
          state.markDone(openInbox.id);
          setOpenInboxId(null);
        }}
      />
    );
  }

  const hasPendingNeedsYou =
    (approvalItem !== null && state.approvalState === "pending") || otherNeedsYou.length > 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      {/* Top greeting header */}
      <div className="flex shrink-0 items-center justify-between border-b border-border bg-card px-4 py-3">
        <div className="flex items-center gap-2.5">
          <Bird size={28} />
          <div>
            <p className="text-body font-semibold text-foreground">Good morning, Maya</p>
            <p className="text-badge text-fg-3 tabular-nums">Acme · As of 6:00 AM</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 rounded-full bg-sunken px-2.5 py-1 text-caption font-medium text-fg-2">
          <span>Inbox</span>
          <UnreadBadge count={state.unreadCount} />
        </div>
      </div>

      {/* Scrollable briefing stream */}
      <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 pt-3.5 pb-20">
        {/* KPIs strip */}
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className="text-caption font-semibold text-fg-2">Numbers</span>
            <PeriodPills period={state.period} onChange={state.setPeriod} />
          </div>
          <div className="flex gap-2.5 overflow-x-auto pb-1">
            {PHONE_METRICS.map((metric) => (
              <CompactMetricCard
                key={metric.id}
                metric={metric}
                period={state.period}
                selected={selectedMetricId === metric.id}
                onSelect={() => {
                  setSelectedMetricId((prev) => (prev === metric.id ? null : metric.id));
                }}
              />
            ))}
          </div>
          {selectedMetric !== null ? (
            <MetricWhyStrip
              metric={selectedMetric}
              period={state.period}
              onAskWhy={() => {
                openChatWith(() => {
                  state.askWhyMetric(selectedMetric);
                });
              }}
              onClose={() => {
                setSelectedMetricId(null);
              }}
            />
          ) : null}
        </section>

        {/* Needs you */}
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-caption font-semibold text-fg-2">Needs you</span>
            {hasPendingNeedsYou ? (
              <span className="text-badge font-medium text-warning">Action needed</span>
            ) : null}
          </div>
          {approvalItem !== null ? (
            <ApprovalCard
              item={approvalItem}
              state={state.approvalState}
              onAllow={() => {
                state.setApprovalState("approved");
                state.markRead(approvalItem.id);
              }}
              onDecline={() => {
                state.setApprovalState("declined");
                state.markRead(approvalItem.id);
              }}
              onDiscuss={() => {
                openChatWith(() => {
                  state.discussInboxItem(approvalItem);
                });
              }}
            />
          ) : null}
          {otherNeedsYou.map((item) => (
            <InboxRow
              key={item.id}
              item={item}
              onOpen={() => {
                state.markRead(item.id);
                setOpenInboxId(item.id);
              }}
            />
          ))}
          {!hasPendingNeedsYou && approvalItem === null ? <AllCaughtUpBanner /> : null}
        </section>

        {/* Kick something off */}
        <KickOffShelf
          onRunSkill={(skill) => {
            openChatWith(() => {
              state.runSkill(skill);
            });
          }}
        />

        {/* Today's digests & alerts */}
        <section className="flex flex-col gap-2">
          <span className="px-0.5 text-caption font-semibold text-fg-2">Today</span>
          {todayItems.map((item) => (
            <InboxRow
              key={item.id}
              item={item}
              onOpen={() => {
                state.markRead(item.id);
                setOpenInboxId(item.id);
              }}
            />
          ))}
        </section>
      </div>

      {/* Floating Ask Dipper bar */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-background via-background to-transparent px-4 pt-4 pb-3.5">
        <button
          type="button"
          onClick={() => {
            setChatOpen(true);
          }}
          className="pointer-events-auto flex h-11 w-full items-center gap-2.5 rounded-full bg-card px-4 text-left shadow-pop ring-1 ring-border transition-colors hover:bg-hover"
        >
          <Bird size={22} />
          <span className="flex-1 text-body text-fg-3">Ask Dipper or run a skill…</span>
          <Sparkles className="size-4 text-brand-strong" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

type TabKey = "pulse" | "inbox" | "chat";

/** Option 2: Three-Tab Companion (Pulse / Inbox / Chat) with a dedicated phone-only KPI view. */
function ThreeTabCompanionPhone(): ReactNode {
  const state = usePhoneState();
  const [tab, setTab] = useState<TabKey>("pulse");
  const [expandedMetricId, setExpandedMetricId] = useState<string | null>(null);
  const [openInboxId, setOpenInboxId] = useState<string | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);

  const openInbox = state.visibleInbox.find((i) => i.id === openInboxId) ?? null;

  const openChatWith = (action: () => void): void => {
    action();
    setOpenInboxId(null);
    setAccountOpen(false);
    setTab("chat");
  };

  const renderAvatarButton = (): ReactNode => (
    <button
      type="button"
      onClick={() => {
        setAccountOpen(true);
      }}
      aria-label="Account menu"
      className="inline-flex size-7 items-center justify-center rounded-full bg-sunken text-badge font-semibold text-foreground ring-1 ring-border hover:bg-hover"
    >
      M
    </button>
  );

  const renderPulse = (): ReactNode => (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <div className="flex shrink-0 items-center justify-between border-b border-border bg-card px-4 py-3">
        <div className="flex items-center gap-2">
          <Bird size={24} />
          <span className="text-body font-semibold text-foreground">Pulse</span>
        </div>
        <div className="flex items-center gap-2">
          <PeriodPills period={state.period} onChange={state.setPeriod} />
          {renderAvatarButton()}
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto p-4">
        {/* Synced-with-Home indicator + Edit-in-chat trigger */}
        <div className="flex items-center justify-between px-0.5">
          <span className="text-badge text-fg-3 tabular-nums">
            Synced with Home · As of 6:00 AM
          </span>
          <button
            type="button"
            onClick={() => {
              openChatWith(() => {
                state.editPulseInChat();
              });
            }}
            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-caption font-medium text-fg-2 hover:bg-hover hover:text-foreground"
          >
            <Pencil className="size-3" aria-hidden="true" />
            Edit
          </button>
        </div>

        {/* All KPIs start collapsed in one unified scannable list; tap any row to expand */}
        <div className="flex flex-col divide-y divide-line-faint overflow-hidden rounded-card bg-card shadow-card">
          {PHONE_METRICS.map((metric) => {
            const data = metric.byPeriod[state.period];
            const expanded = expandedMetricId === metric.id;
            return (
              <div key={metric.id} className="flex flex-col">
                <button
                  type="button"
                  onClick={() => {
                    setExpandedMetricId((prev) => (prev === metric.id ? null : metric.id));
                  }}
                  aria-expanded={expanded}
                  className="flex w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-hover"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-label font-semibold text-foreground">{metric.title}</p>
                    <p className="text-badge text-fg-3">{data.comparison}</p>
                  </div>
                  <div className="w-16 shrink-0">
                    <Sparkline current={data.current} previous={data.previous} className="h-6" />
                  </div>
                  <div className="flex flex-col items-end gap-0.5 tabular-nums">
                    <span className="text-body font-bold text-foreground">{data.value}</span>
                    <DeltaBadge
                      delta={data.delta}
                      direction={data.direction}
                      sentiment={data.sentiment}
                    />
                  </div>
                </button>
                {expanded ? (
                  <div className="flex flex-col gap-2.5 bg-sunken px-3.5 py-3">
                    <Sparkline current={data.current} previous={data.previous} className="h-11" />
                    <div className="divide-y divide-line-faint">
                      {data.whyBreakdown.map((row) => (
                        <div
                          key={row.label}
                          className="flex items-center justify-between py-1 text-caption tabular-nums"
                        >
                          <span className="text-fg-2">{row.label}</span>
                          <span className="font-medium text-foreground">
                            {row.value} · <span className="text-fg-3">{row.change}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        openChatWith(() => {
                          state.askWhyMetric(metric);
                        });
                      }}
                      className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-card px-2.5 text-caption font-medium text-foreground shadow-card hover:bg-hover"
                    >
                      <Sparkles className="size-3.5 text-brand-strong" aria-hidden="true" />
                      Ask Dipper why
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      {/* Pinned skills shelf anchored above the tab bar */}
      <div className="shrink-0 border-t border-line-faint bg-background px-4 pt-2.5 pb-2">
        <KickOffShelf
          onRunSkill={(skill) => {
            openChatWith(() => {
              state.runSkill(skill);
            });
          }}
        />
      </div>
    </div>
  );

  const renderInbox = (): ReactNode => {
    if (openInbox !== null) {
      return (
        <InboxDetailView
          item={openInbox}
          approvalState={state.approvalState}
          onBack={() => {
            setOpenInboxId(null);
          }}
          onAllow={() => {
            state.setApprovalState("approved");
          }}
          onDecline={() => {
            state.setApprovalState("declined");
          }}
          onDiscuss={() => {
            openChatWith(() => {
              state.discussInboxItem(openInbox);
            });
          }}
          onMarkDone={() => {
            state.markDone(openInbox.id);
            setOpenInboxId(null);
          }}
        />
      );
    }

    const needsYou = state.visibleInbox.filter((i) => i.section === "needs_you");
    const today = state.visibleInbox.filter((i) => i.section === "today");
    const earlier = state.visibleInbox.filter((i) => i.section === "earlier");

    return (
      <div className="flex min-h-0 flex-1 flex-col bg-background">
        <div className="flex shrink-0 items-center justify-between border-b border-border bg-card px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="text-body font-semibold text-foreground">Inbox</span>
            <UnreadBadge count={state.unreadCount} />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-caption text-fg-3">Acme</span>
            {renderAvatarButton()}
          </div>
        </div>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
          <section className="flex flex-col gap-2">
            <span className="px-0.5 text-caption font-semibold text-fg-2">Needs you</span>
            {needsYou.length === 0 ? (
              <AllCaughtUpBanner />
            ) : (
              needsYou.map((item) =>
                item.kind === "approval" ? (
                  <ApprovalCard
                    key={item.id}
                    item={item}
                    state={state.approvalState}
                    onAllow={() => {
                      state.setApprovalState("approved");
                      state.markRead(item.id);
                    }}
                    onDecline={() => {
                      state.setApprovalState("declined");
                      state.markRead(item.id);
                    }}
                    onDiscuss={() => {
                      openChatWith(() => {
                        state.discussInboxItem(item);
                      });
                    }}
                  />
                ) : (
                  <InboxRow
                    key={item.id}
                    item={item}
                    onOpen={() => {
                      state.markRead(item.id);
                      setOpenInboxId(item.id);
                    }}
                  />
                ),
              )
            )}
          </section>

          {today.length > 0 ? (
            <section className="flex flex-col gap-2">
              <span className="px-0.5 text-caption font-semibold text-fg-2">Today</span>
              {today.map((item) => (
                <InboxRow
                  key={item.id}
                  item={item}
                  onOpen={() => {
                    state.markRead(item.id);
                    setOpenInboxId(item.id);
                  }}
                />
              ))}
            </section>
          ) : null}

          {earlier.length > 0 ? (
            <section className="flex flex-col gap-2">
              <span className="px-0.5 text-caption font-semibold text-fg-2">Earlier</span>
              {earlier.map((item) => (
                <InboxRow
                  key={item.id}
                  item={item}
                  onOpen={() => {
                    state.markRead(item.id);
                    setOpenInboxId(item.id);
                  }}
                />
              ))}
            </section>
          ) : null}
        </div>
      </div>
    );
  };

  const tabs: readonly {
    readonly key: TabKey;
    readonly label: string;
    readonly icon: typeof Activity;
    readonly badge?: number;
  }[] = [
    { key: "pulse", label: "Pulse", icon: Activity },
    { key: "inbox", label: "Inbox", icon: Inbox, badge: state.unreadCount },
    { key: "chat", label: "Chat", icon: MessageSquare },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {tab === "pulse"
        ? renderPulse()
        : tab === "inbox"
          ? renderInbox()
          : (
              <MobileChatView
                turns={state.chatTurns}
                onSend={state.sendFreeform}
                onRunSkill={state.runSkill}
              />
            )}

      {/* Lightweight account sheet */}
      {accountOpen ? (
        <div className="absolute inset-0 z-20 flex flex-col justify-end bg-scrim">
          <div className="flex flex-col gap-3 rounded-t-card bg-card p-4 shadow-panel">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-body font-semibold text-foreground">Maya Chen</p>
                <p className="text-caption text-fg-2">maya@acme.com · Admin</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setAccountOpen(false);
                }}
                aria-label="Close account sheet"
                className="rounded-md p-1 text-fg-3 hover:bg-hover hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="divide-y divide-line-faint rounded-control bg-sunken px-3">
              <div className="flex items-center justify-between py-2.5 text-caption">
                <span className="text-fg-2">Pulse metrics</span>
                <button
                  type="button"
                  onClick={() => {
                    openChatWith(() => {
                      state.editPulseInChat();
                    });
                  }}
                  className="font-medium text-brand-strong hover:underline"
                >
                  Synced with Home · Edit
                </button>
              </div>
              <div className="flex items-center justify-between py-2.5 text-caption">
                <span className="text-fg-2">Appearance</span>
                <span className="font-medium text-foreground">Follows device</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setAccountOpen(false);
              }}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-border bg-card px-3 text-label font-medium text-foreground hover:bg-hover"
            >
              <LogOut className="size-4 text-fg-2" aria-hidden="true" />
              Sign out
            </button>
          </div>
        </div>
      ) : null}

      {/* Bottom iOS-style tab bar */}
      <nav
        aria-label="Phone navigation"
        className="grid shrink-0 grid-cols-3 border-t border-border bg-card px-2 pt-1.5 pb-2.5"
      >
        {tabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setTab(item.key);
                setOpenInboxId(null);
              }}
              className={cn(
                "relative flex flex-col items-center gap-0.5 rounded-md py-1 text-badge font-medium transition-colors",
                active ? "text-brand-strong" : "text-fg-2 hover:text-foreground",
              )}
            >
              <span className="relative">
                <Icon className="size-5" aria-hidden="true" />
                {item.badge !== undefined && item.badge > 0 ? (
                  <span className="absolute -top-1 -right-2.5">
                    <UnreadBadge count={item.badge} />
                  </span>
                ) : null}
              </span>
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

const meta: Meta = {
  title: "Prototypes/Phone PWA",
  parameters: {
    layout: "fullscreen",
  },
};

export default meta;

type Story = StoryObj;

export const MorningBriefing: Story = {
  render: () => (
    <div className="flex min-h-screen items-center justify-center bg-sunken p-6">
      <PhoneFrame
        label="Option 1 · Morning Briefing"
        subtitle="Feed-first stream: KPIs, Needs you, Today, and a floating Ask Dipper bar"
      >
        <MorningBriefingPhone />
      </PhoneFrame>
    </div>
  ),
};

export const ThreeTabCompanion: Story = {
  render: () => (
    <div className="flex min-h-screen items-center justify-center bg-sunken p-6">
      <PhoneFrame
        label="Option 2 · Three-Tab Companion"
        subtitle="Dedicated Pulse (phone-only KPIs), Inbox, and Chat tabs"
      >
        <ThreeTabCompanionPhone />
      </PhoneFrame>
    </div>
  ),
};

/** Upgraded desktop-link handoff when opening an App URL on a phone. */
function BiggerScreenHandoffPhone(): ReactNode {
  const [openedChat, setOpenedChat] = useState(false);
  const [turns, setTurns] = useState<readonly ChatTurn[]>([
    {
      id: "handoff-1",
      role: "user",
      text: "Give me the highlights from Weekly sales",
    },
    {
      id: "handoff-2",
      role: "assistant",
      text: "Weekly sales is pacing +11.4% over the last 7 completed days ($42,810 net revenue on 486 orders). The one soft spot is MER at 3.4x after Meta Prospecting scaled on Thursday.",
      asOf: "As of 6:00 AM",
      cardTitle: "Weekly sales · Last 7 completed days",
      rows: [
        { label: "Net revenue", value: "$42,810", change: "+11.4%" },
        { label: "Orders", value: "486", change: "+8.2%" },
        { label: "MER", value: "3.4x", change: "-6.1%" },
      ],
    },
  ]);

  if (openedChat) {
    return (
      <MobileChatView
        title="Weekly sales"
        turns={turns}
        onSend={(text) => {
          setTurns((prev) => [
            ...prev,
            { id: `hu-${String(prev.length + 1)}`, role: "user", text },
            {
              id: `ha-${String(prev.length + 2)}`,
              role: "assistant",
              text: `Looked at Weekly sales for "${text}". Net revenue is $42,810 over the last 7 completed days.`,
              asOf: "As of 6:00 AM",
            },
          ]);
        }}
        onRunSkill={(skill) => {
          setTurns((prev) => [
            ...prev,
            { id: `hu-${String(prev.length + 1)}`, role: "user", text: skill.prompt },
            {
              id: `ha-${String(prev.length + 2)}`,
              role: "assistant",
              text: skill.reply,
              asOf: "As of 6:00 AM",
              cardTitle: skill.label,
              ...(skill.replyRows === undefined ? {} : { rows: skill.replyRows }),
            },
          ]);
        }}
        onBack={() => {
          setOpenedChat(false);
        }}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 bg-background px-6 text-center">
      <Bird size={56} blinks />
      <div className="flex flex-col gap-1.5">
        <p className="text-title font-semibold text-foreground">
          Weekly sales is built for bigger screens
        </p>
        <p className="text-body text-fg-2">
          Open this link on a laptop or desktop for the full dashboard, or ask Dipper about it right
          here.
        </p>
      </div>
      <div className="flex w-full flex-col gap-2 pt-1">
        <button
          type="button"
          onClick={() => {
            setOpenedChat(true);
          }}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-label font-medium text-primary-foreground hover:opacity-90"
        >
          <Sparkles className="size-4" aria-hidden="true" />
          Ask Dipper about Weekly sales
        </button>
        <button
          type="button"
          onClick={() => {
            setOpenedChat(false);
          }}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md border border-border bg-card px-4 text-label font-medium text-foreground hover:bg-hover"
        >
          <Activity className="size-4 text-fg-2" aria-hidden="true" />
          Open Pulse
        </button>
      </div>
      <div className="flex items-center gap-1.5 pt-2 text-caption text-fg-3">
        <Monitor className="size-3.5" aria-hidden="true" />
        <span>Link kept intact for desktop</span>
      </div>
    </div>
  );
}

export const BiggerScreenHandoff: Story = {
  render: () => (
    <div className="flex min-h-screen items-center justify-center bg-sunken p-6">
      <PhoneFrame
        label="Desktop Link Handoff"
        subtitle="Opening /apps/weekly-sales on a phone offers Chat or Pulse instead of a dead end"
      >
        <BiggerScreenHandoffPhone />
      </PhoneFrame>
    </div>
  ),
};

export const SideBySide: Story = {
  render: () => (
    <div className="flex min-h-screen flex-wrap items-start justify-center gap-8 bg-sunken p-8">
      <PhoneFrame
        label="Option 1 · Morning Briefing"
        subtitle="One vertical stream + floating Ask Dipper bar"
      >
        <MorningBriefingPhone />
      </PhoneFrame>
      <div className="hidden self-center text-fg-3 xl:flex xl:flex-col xl:items-center xl:gap-1">
        <ChevronRight className="size-5" aria-hidden="true" />
        <span className="text-badge font-medium">vs</span>
      </div>
      <PhoneFrame
        label="Option 2 · Three-Tab Companion"
        subtitle="Pulse / Inbox / Chat bottom tab bar"
      >
        <ThreeTabCompanionPhone />
      </PhoneFrame>
    </div>
  ),
};
