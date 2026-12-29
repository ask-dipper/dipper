// Three-tab phone companion shell (concept/phone.md): Pulse, Inbox (with unread badge), and Chat,
// plus a calm inline offline notice and lightweight Account sheet.
import type { PulseMode, PulsePeriod } from "@dipper/core/browser";
import { Activity, Inbox, MessageSquare, WifiOff } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { Api, Session } from "../api.ts";
import { Bird } from "../brand/bird.tsx";
import { finishSignOut } from "../browser/session.ts";
import type { ChatApi } from "../chat/chat-api.ts";
import { navigate } from "../navigation/router.tsx";
import { BiggerScreen } from "../states/bigger-screen.tsx";
import { usePageTitle } from "../states/title.ts";
import { AccountSheet } from "./account-sheet.tsx";
import { PHONE_TAB_PATH, phoneRouteOf, type PhoneRoute, type PhoneTab } from "./phone-routes.ts";
import { PeriodToggle, PulseTab, type PulseApi } from "./pulse-tab.tsx";

type PhoneShellApi = Pick<Api, "inboxCount" | "signOut"> & PulseApi;

export interface PhoneShellProps {
  readonly session: Session;
  readonly api: PhoneShellApi;
  readonly chat?: Pick<ChatApi, "status"> | undefined;
  readonly pathname: string;
  readonly chatAvailable?: boolean | undefined;
}

const TAB_TITLES: Readonly<Record<PhoneTab, string>> = {
  pulse: "Pulse",
  inbox: "Inbox",
  chat: "Chat",
};

function useOnline(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  useEffect(() => {
    const up = (): void => {
      setOnline(true);
    };
    const down = (): void => {
      setOnline(false);
    };
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  return online;
}

function useUnreadCount(api: Pick<Api, "inboxCount">, active: boolean): number {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (!active) {
      return undefined;
    }
    const controller = new AbortController();
    void api
      .inboxCount(controller.signal)
      .then((count) => {
        setUnread(count);
      })
      .catch(() => {
        // Keep the last known unread count if the network fails.
      });
    return () => {
      controller.abort();
    };
  }, [api, active]);
  return unread;
}

function initialLetter(session: Session): string {
  const name = session.name?.trim() ?? "";
  const email = session.current?.trim() ?? "";
  const source = name !== "" ? name : email !== "" ? email : "D";
  return source.charAt(0).toUpperCase();
}

function OfflineNotice(): ReactNode {
  return (
    <div
      role="status"
      className="flex shrink-0 items-center gap-2 border-b border-line-faint bg-warning-bg px-4 py-2 text-caption font-medium text-warning"
    >
      <WifiOff className="size-4 shrink-0" aria-hidden="true" />
      <span>You’re offline. Reconnect to load fresh numbers or send messages.</span>
    </div>
  );
}

function PhoneHeader({
  tab,
  initial,
  period,
  onPeriodChange,
  onOpenAccount,
}: {
  readonly tab: PhoneTab;
  readonly initial: string;
  readonly period: PulsePeriod;
  readonly onPeriodChange: (next: PulsePeriod) => void;
  readonly onOpenAccount: () => void;
}): ReactNode {
  return (
    <header className="safe-top flex shrink-0 items-center justify-between border-b border-border bg-card px-4 py-3">
      <div className="flex items-center gap-2">
        {tab === "pulse" ? <Bird size={24} /> : null}
        <h1 className="text-body font-semibold text-foreground">{TAB_TITLES[tab]}</h1>
      </div>
      <div className="flex items-center gap-2">
        {tab === "pulse" ? <PeriodToggle period={period} onChange={onPeriodChange} /> : null}
        {tab === "chat" ? null : (
          <button
            type="button"
            onClick={onOpenAccount}
            aria-label="Account menu"
            className="inline-flex size-8 items-center justify-center rounded-full bg-sunken text-caption font-semibold text-foreground ring-1 ring-border hover:bg-hover"
          >
            {initial}
          </button>
        )}
      </div>
    </header>
  );
}

function PhoneTabBar({
  activeTab,
  unread,
}: {
  readonly activeTab: PhoneTab;
  readonly unread: number;
}): ReactNode {
  const tabs: readonly {
    readonly key: PhoneTab;
    readonly label: string;
    readonly icon: typeof Activity;
    readonly badge?: number;
  }[] = [
    { key: "pulse", label: "Pulse", icon: Activity },
    { key: "inbox", label: "Inbox", icon: Inbox, badge: unread },
    { key: "chat", label: "Chat", icon: MessageSquare },
  ];

  return (
    <nav
      aria-label="Phone navigation"
      className="safe-bottom grid shrink-0 grid-cols-3 border-t border-border bg-card px-2 pt-1.5 pb-2"
    >
      {tabs.map((item) => {
        const Icon = item.icon;
        const active = activeTab === item.key;
        return (
          <button
            key={item.key}
            type="button"
            aria-current={active ? "page" : undefined}
            onClick={() => {
              navigate(PHONE_TAB_PATH[item.key]);
            }}
            className={cn(
              "relative flex flex-col items-center gap-0.5 rounded-md py-1 text-badge font-medium transition-colors",
              active ? "text-brand-strong" : "text-fg-2 hover:text-foreground",
            )}
          >
            <span className="relative">
              <Icon className="size-5" aria-hidden="true" />
              {item.badge !== undefined && item.badge > 0 ? (
                <span className="absolute -top-1 -right-2.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 text-badge font-semibold text-brand-foreground tabular-nums">
                  {item.badge}
                </span>
              ) : null}
            </span>
            <span>{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

function PhoneTabPlaceholder({
  route,
  pendingPrompt,
}: {
  readonly route: Extract<PhoneRoute, { readonly kind: "tab" }>;
  readonly pendingPrompt?: string | undefined;
}): ReactNode {
  const subtitle =
    route.tab === "inbox"
      ? "Alerts, routine reports, and approvals live here."
      : (pendingPrompt ?? "Ask Dipper or run a skill here.");
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center">
      <Bird size={36} />
      <p className="text-body font-semibold text-foreground">{TAB_TITLES[route.tab]}</p>
      <p className="max-w-64 text-caption text-fg-2">{subtitle}</p>
    </div>
  );
}

function usePhoneSignOut(api: Pick<Api, "signOut">) {
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | undefined>(undefined);
  const signOut = (): void => {
    setSigningOut(true);
    setSignOutError(undefined);
    void api
      .signOut()
      .then(() => {
        finishSignOut();
      })
      .catch((error: unknown) => {
        setSigningOut(false);
        setSignOutError(error instanceof Error ? error.message : "Could not sign out.");
      });
  };
  return {
    signingOut,
    signOutError,
    clearError: () => {
      setSignOutError(undefined);
    },
    signOut,
  };
}

function usePulseState(api: Pick<Api, "pulseSet">) {
  const [period, setPeriod] = useState<PulsePeriod>("7d");
  const [pulseMode, setPulseMode] = useState<PulseMode>("sync_home");
  const [canChoose, setCanChoose] = useState(true);
  const changePeriod = (next: PulsePeriod): void => {
    setPeriod(next);
    if (!canChoose) {
      return;
    }
    void api.pulseSet({ period: next }).catch(() => {
      // Keep the chosen period in view even if persistence fails.
    });
  };
  const onPulseKnown = (info: { readonly mode: PulseMode; readonly canChoose: boolean }): void => {
    setPulseMode(info.mode);
    setCanChoose(info.canChoose);
  };
  return { period, setPeriod, pulseMode, canChoose, onPulseKnown, changePeriod };
}

function useChatAvailable(
  chat: Pick<ChatApi, "status"> | undefined,
  explicit: boolean | undefined,
): boolean {
  const [available, setAvailable] = useState(explicit ?? chat !== undefined);
  useEffect(() => {
    if (explicit !== undefined || chat === undefined) {
      return undefined;
    }
    let cancelled = false;
    void chat
      .status()
      .then((status) => {
        if (!cancelled) {
          setAvailable(status.available);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAvailable(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [chat, explicit]);
  return explicit ?? available;
}

function PhoneMain({
  route,
  api,
  chatAvailable,
  period,
  pendingPrompt,
  onPeriodChange,
  onPulseKnown,
  onAskChat,
}: {
  readonly route: Extract<PhoneRoute, { readonly kind: "tab" }>;
  readonly api: PhoneShellApi;
  readonly chatAvailable: boolean;
  readonly period: PulsePeriod;
  readonly pendingPrompt: string | undefined;
  readonly onPeriodChange: (period: PulsePeriod) => void;
  readonly onPulseKnown: (info: { readonly mode: PulseMode; readonly canChoose: boolean }) => void;
  readonly onAskChat: (prompt: string) => void;
}): ReactNode {
  return (
    <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {route.tab === "pulse" ? (
        <PulseTab
          api={api}
          chatAvailable={chatAvailable}
          period={period}
          onPeriodChange={onPeriodChange}
          onPulseKnown={onPulseKnown}
          onAskChat={onAskChat}
        />
      ) : (
        <PhoneTabPlaceholder route={route} pendingPrompt={pendingPrompt} />
      )}
    </main>
  );
}

interface PhoneTabsProps {
  readonly session: Session;
  readonly api: PhoneShellApi;
  readonly route: Extract<PhoneRoute, { readonly kind: "tab" }>;
  readonly chatAvailable: boolean;
  readonly online: boolean;
  readonly unread: number;
}

const EDIT_PULSE_PROMPT = "I'd like to customize the metrics on my phone Pulse.";

function PhoneTabsView(props: PhoneTabsProps): ReactNode {
  const { session, api, route, chatAvailable, online, unread } = props;
  const pulse = usePulseState(api);
  const [pendingPrompt, setPendingPrompt] = useState<string | undefined>(undefined);
  const [accountOpen, setAccountOpen] = useState(false);
  const signOut = usePhoneSignOut(api);
  const askChat = (prompt: string): void => {
    setAccountOpen(false);
    setPendingPrompt(prompt);
    navigate(PHONE_TAB_PATH.chat);
  };
  const editPulse =
    chatAvailable && pulse.canChoose
      ? () => {
          askChat(EDIT_PULSE_PROMPT);
        }
      : undefined;

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <PhoneHeader
        tab={route.tab}
        initial={initialLetter(session)}
        period={pulse.period}
        onPeriodChange={pulse.changePeriod}
        onOpenAccount={() => {
          signOut.clearError();
          setAccountOpen(true);
        }}
      />
      {online ? null : <OfflineNotice />}
      <PhoneMain
        route={route}
        api={api}
        chatAvailable={chatAvailable}
        period={pulse.period}
        pendingPrompt={pendingPrompt}
        onPeriodChange={pulse.setPeriod}
        onPulseKnown={pulse.onPulseKnown}
        onAskChat={askChat}
      />
      <PhoneTabBar activeTab={route.tab} unread={unread} />
      {accountOpen ? (
        <AccountSheet
          session={session}
          pulseLabel={pulse.pulseMode === "sync_home" ? "Synced with Home" : "Custom"}
          onEditPulse={editPulse}
          signingOut={signOut.signingOut}
          signOutError={signOut.signOutError}
          onSignOut={signOut.signOut}
          onClose={() => {
            setAccountOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

export function PhoneShell({
  session,
  api,
  chat,
  pathname,
  chatAvailable,
}: PhoneShellProps): ReactNode {
  const route = phoneRouteOf(pathname);
  const online = useOnline();
  const unread = useUnreadCount(api, route.kind === "tab" && online);
  const hasChat = useChatAvailable(chat, chatAvailable);
  usePageTitle(route.kind === "tab" ? TAB_TITLES[route.tab] : "Open on a computer");
  if (route.kind === "handoff") {
    return <BiggerScreen />;
  }
  return (
    <PhoneTabsView
      session={session}
      api={api}
      route={route}
      chatAvailable={hasChat}
      online={online}
      unread={unread}
    />
  );
}
