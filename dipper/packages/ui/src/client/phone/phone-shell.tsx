// Three-tab phone companion shell (concept/phone.md): Pulse, Inbox (with unread badge), and Chat,
// plus a calm inline offline notice and lightweight Account sheet.
import type { PulseMode, PulsePeriod } from "@dipper/core/browser";
import { Activity, Inbox, MessageSquare, WifiOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { Api, Session } from "../api.ts";
import { Bird } from "../brand/bird.tsx";
import { finishSignOut } from "../browser/session.ts";
import type { ChatApi } from "../chat/chat-api.ts";
import { ChatLists, useChatDock, type Dock } from "../chat/dock.tsx";
import { DrawnProvider } from "../components/draw-in.tsx";
import { useAnswers, useInboxChanges } from "../data/change-signal.ts";
import { OpenAppProvider } from "../data/open-app.ts";
import { navigate } from "../navigation/router.tsx";
import { PageChatProvider, type PageChat } from "../page-chat.ts";
import { usePageTitle } from "../states/title.ts";
import { AccountSheet } from "./account-sheet.tsx";
import { PhoneChatTab } from "./phone-chat.tsx";
import { PhoneHandoff, type HandoffApi } from "./phone-handoff.tsx";
import { PHONE_TAB_PATH, phoneRouteOf, type PhoneRoute, type PhoneTab } from "./phone-routes.ts";
import { PeriodToggle, PulseTab, type PulseApi } from "./pulse-tab.tsx";

type PhoneShellApi = Pick<Api, "inboxCount" | "signOut"> & PulseApi & HandoffApi;

export interface PhoneShellProps {
  readonly session: Session;
  readonly api: PhoneShellApi;
  readonly chat?: ChatApi | undefined;
  readonly pathname: string;
  readonly chatAvailable?: boolean | undefined;
  readonly renderInbox?: ((itemId?: string) => ReactNode) | undefined;
}

const TAB_TITLES: Readonly<Record<PhoneTab, string>> = {
  pulse: "Pulse",
  inbox: "Inbox",
  chat: "Chat",
};

const EDIT_PULSE_PROMPT = "I'd like to customize the metrics on my phone Pulse.";
const NO_PINS = { pinned: [] as const, recent: [] as const };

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
  const revision = useInboxChanges() + useAnswers();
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
  }, [api, active, revision]);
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
  route,
  initial,
  period,
  onPeriodChange,
  onOpenAccount,
}: {
  readonly route: Extract<PhoneRoute, { readonly kind: "tab" }>;
  readonly initial: string;
  readonly period: PulsePeriod;
  readonly onPeriodChange: (next: PulsePeriod) => void;
  readonly onOpenAccount: () => void;
}): ReactNode {
  if (route.tab === "chat" || (route.tab === "inbox" && route.itemId !== undefined)) {
    return null;
  }
  return (
    <header className="safe-top flex shrink-0 items-center justify-between border-b border-border bg-card px-4 py-3">
      <div className="flex items-center gap-2">
        {route.tab === "pulse" ? <Bird size={24} /> : null}
        <h1 className="text-body font-semibold text-foreground">{TAB_TITLES[route.tab]}</h1>
      </div>
      <div className="flex items-center gap-2">
        {route.tab === "pulse" ? <PeriodToggle period={period} onChange={onPeriodChange} /> : null}
        <button
          type="button"
          onClick={onOpenAccount}
          aria-label="Account menu"
          className="inline-flex size-8 items-center justify-center rounded-full bg-sunken text-caption font-semibold text-foreground ring-1 ring-border hover:bg-hover"
        >
          {initial}
        </button>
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
  const onPulseKnown = useCallback(
    (info: { readonly mode: PulseMode; readonly canChoose: boolean }): void => {
      setPulseMode(info.mode);
      setCanChoose(info.canChoose);
    },
    [],
  );
  return { period, setPeriod, pulseMode, canChoose, onPulseKnown, changePeriod };
}

function usePhonePageChat(dock: Dock | undefined): PageChat | undefined {
  const base = dock?.page;
  return useMemo<PageChat | undefined>(() => {
    if (base === undefined) {
      return undefined;
    }
    return {
      ...base,
      ask: (message) => {
        base.ask(message);
        navigate(PHONE_TAB_PATH.chat);
      },
      open: (id) => {
        base.open(id);
        navigate(PHONE_TAB_PATH.chat);
      },
    };
  }, [base]);
}

function PhoneMain({
  session,
  route,
  api,
  dock,
  chatAvailable,
  period,
  renderInbox,
  onPeriodChange,
  onPulseKnown,
  onAskChat,
}: {
  readonly session: Session;
  readonly route: Extract<PhoneRoute, { readonly kind: "tab" }>;
  readonly api: PhoneShellApi;
  readonly dock: Dock | undefined;
  readonly chatAvailable: boolean;
  readonly period: PulsePeriod;
  readonly renderInbox?: ((itemId?: string) => ReactNode) | undefined;
  readonly onPeriodChange: (period: PulsePeriod) => void;
  readonly onPulseKnown: (info: { readonly mode: PulseMode; readonly canChoose: boolean }) => void;
  readonly onAskChat: (prompt: string) => void;
}): ReactNode {
  if (route.tab === "inbox") {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {renderInbox === undefined ? null : renderInbox(route.itemId)}
      </div>
    );
  }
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
        <PhoneChatTab session={session} dock={dock} conversationId={route.conversationId} />
      )}
    </main>
  );
}

interface PhoneTabsProps {
  readonly session: Session;
  readonly api: PhoneShellApi;
  readonly dock: Dock | undefined;
  readonly route: PhoneRoute;
  readonly chatAvailable: boolean;
  readonly online: boolean;
  readonly unread: number;
  readonly renderInbox?: ((itemId?: string) => ReactNode) | undefined;
}

function PhoneProviders({
  dock,
  pageChat,
  tab,
  children,
}: {
  readonly dock: Dock | undefined;
  readonly pageChat: PageChat | undefined;
  readonly tab: PhoneTab;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <DrawnProvider>
      <PageChatProvider value={pageChat}>
        {dock === undefined ? (
          children
        ) : (
          <ChatLists
            api={dock.panel?.api}
            listMetrics={dock.panel === undefined ? undefined : dock.listMetrics}
            home={tab === "pulse"}
            opened={tab === "chat" || tab === "inbox"}
          >
            <OpenAppProvider value={dock.store}>{children}</OpenAppProvider>
          </ChatLists>
        )}
      </PageChatProvider>
    </DrawnProvider>
  );
}

function useAskPhoneChat(pageChat: PageChat | undefined, closeAccount: () => void) {
  return (prompt: string): void => {
    closeAccount();
    if (pageChat !== undefined) {
      pageChat.ask({ text: prompt });
    } else {
      navigate(PHONE_TAB_PATH.chat);
    }
  };
}

function PhoneAccountOverlay({
  session,
  pulse,
  signOut,
  chatAvailable,
  askChat,
  onClose,
}: {
  readonly session: Session;
  readonly pulse: ReturnType<typeof usePulseState>;
  readonly signOut: ReturnType<typeof usePhoneSignOut>;
  readonly chatAvailable: boolean;
  readonly askChat: (prompt: string) => void;
  readonly onClose: () => void;
}): ReactNode {
  const editPulse =
    chatAvailable && pulse.canChoose
      ? () => {
          askChat(EDIT_PULSE_PROMPT);
        }
      : undefined;
  return (
    <AccountSheet
      session={session}
      pulseLabel={pulse.pulseMode === "sync_home" ? "Synced with Home" : "Custom"}
      onEditPulse={editPulse}
      signingOut={signOut.signingOut}
      signOutError={signOut.signOutError}
      onSignOut={signOut.signOut}
      onClose={onClose}
    />
  );
}

function PhoneTabsBody(
  props: Omit<PhoneTabsProps, "route"> & {
    readonly route: Extract<PhoneRoute, { readonly kind: "tab" }>;
    readonly pageChat: PageChat | undefined;
    readonly askChat: (prompt: string) => void;
    readonly accountOpen: boolean;
    readonly setAccountOpen: (open: boolean) => void;
  },
): ReactNode {
  const pulse = usePulseState(props.api);
  const signOut = usePhoneSignOut(props.api);
  usePageTitle(TAB_TITLES[props.route.tab]);

  return (
    <PhoneProviders dock={props.dock} pageChat={props.pageChat} tab={props.route.tab}>
      <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
        <PhoneHeader
          route={props.route}
          initial={initialLetter(props.session)}
          period={pulse.period}
          onPeriodChange={pulse.changePeriod}
          onOpenAccount={() => {
            signOut.clearError();
            props.setAccountOpen(true);
          }}
        />
        {props.online ? null : <OfflineNotice />}
        <PhoneMain
          session={props.session}
          route={props.route}
          api={props.api}
          dock={props.dock}
          chatAvailable={props.chatAvailable}
          period={pulse.period}
          renderInbox={props.renderInbox}
          onPeriodChange={pulse.setPeriod}
          onPulseKnown={pulse.onPulseKnown}
          onAskChat={props.askChat}
        />
        <PhoneTabBar activeTab={props.route.tab} unread={props.unread} />
        {props.accountOpen ? (
          <PhoneAccountOverlay
            session={props.session}
            pulse={pulse}
            signOut={signOut}
            chatAvailable={props.chatAvailable}
            askChat={props.askChat}
            onClose={() => {
              props.setAccountOpen(false);
            }}
          />
        ) : null}
      </div>
    </PhoneProviders>
  );
}

function PhoneTabsView(props: PhoneTabsProps): ReactNode {
  const { session, api, dock, route, chatAvailable } = props;
  const [accountOpen, setAccountOpen] = useState(false);
  const pageChat = usePhonePageChat(dock);
  const askChat = useAskPhoneChat(pageChat, () => {
    setAccountOpen(false);
  });
  if (route.kind === "handoff") {
    return (
      <PhoneHandoff
        pathname={route.pathname}
        session={session}
        api={api}
        chatAvailable={chatAvailable}
        onAskChat={askChat}
        onOpenPulse={() => {
          navigate(PHONE_TAB_PATH.pulse);
        }}
      />
    );
  }
  return (
    <PhoneTabsBody
      {...props}
      route={route}
      pageChat={pageChat}
      askChat={askChat}
      accountOpen={accountOpen}
      setAccountOpen={setAccountOpen}
    />
  );
}

function PhoneShellWithChat({
  session,
  api,
  chat,
  route,
  chatAvailable,
  online,
  unread,
  renderInbox,
}: Omit<PhoneTabsProps, "dock" | "chatAvailable"> & {
  readonly chat: ChatApi;
  readonly chatAvailable?: boolean | undefined;
}): ReactNode {
  const editor = session.role === "editor" || session.role === "developer";
  const copyId = session.role === "developer" || session.admin || session.support === true;
  const dock = useChatDock(
    chat,
    useMemo(() => ({ editor, copyId, pins: NO_PINS }), [editor, copyId]),
  );
  return (
    <PhoneTabsView
      session={session}
      api={api}
      dock={dock}
      route={route}
      chatAvailable={chatAvailable ?? dock.ask !== undefined}
      online={online}
      unread={unread}
      renderInbox={renderInbox}
    />
  );
}

export function PhoneShell({
  session,
  api,
  chat,
  pathname,
  chatAvailable,
  renderInbox,
}: PhoneShellProps): ReactNode {
  const route = phoneRouteOf(pathname);
  const online = useOnline();
  const unread = useUnreadCount(api, route.kind === "tab" && online);
  if (chat !== undefined) {
    return (
      <PhoneShellWithChat
        session={session}
        api={api}
        chat={chat}
        route={route}
        chatAvailable={chatAvailable}
        online={online}
        unread={unread}
        renderInbox={renderInbox}
      />
    );
  }
  return (
    <PhoneTabsView
      session={session}
      api={api}
      dock={undefined}
      route={route}
      chatAvailable={chatAvailable ?? false}
      online={online}
      unread={unread}
      renderInbox={renderInbox}
    />
  );
}
