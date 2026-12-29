// Three-tab phone companion shell (concept/phone.md): Pulse, Inbox (with unread badge), and Chat,
// plus a calm inline offline notice and lightweight Account sheet.
import { Activity, Inbox, MessageSquare, WifiOff } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { Api, Session } from "../api.ts";
import { Bird } from "../brand/bird.tsx";
import { finishSignOut } from "../browser/session.ts";
import { navigate } from "../navigation/router.tsx";
import { BiggerScreen } from "../states/bigger-screen.tsx";
import { usePageTitle } from "../states/title.ts";
import { AccountSheet } from "./account-sheet.tsx";
import { PHONE_TAB_PATH, phoneRouteOf, type PhoneRoute, type PhoneTab } from "./phone-routes.ts";

export interface PhoneShellProps {
  readonly session: Session;
  readonly api: Pick<Api, "inboxCount" | "signOut">;
  readonly pathname: string;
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
  onOpenAccount,
}: {
  readonly tab: PhoneTab;
  readonly initial: string;
  readonly onOpenAccount: () => void;
}): ReactNode {
  return (
    <header className="safe-top flex shrink-0 items-center justify-between border-b border-border bg-card px-4 py-3">
      <div className="flex items-center gap-2">
        {tab === "pulse" ? <Bird size={24} /> : null}
        <h1 className="text-body font-semibold text-foreground">{TAB_TITLES[tab]}</h1>
      </div>
      <button
        type="button"
        onClick={onOpenAccount}
        aria-label="Account menu"
        className="inline-flex size-8 items-center justify-center rounded-full bg-sunken text-caption font-semibold text-foreground ring-1 ring-border hover:bg-hover"
      >
        {initial}
      </button>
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
}: {
  readonly route: Extract<PhoneRoute, { readonly kind: "tab" }>;
}): ReactNode {
  const subtitle =
    route.tab === "pulse"
      ? "Your 7-day and 30-day numbers live here."
      : route.tab === "inbox"
        ? "Alerts, routine reports, and approvals live here."
        : "Ask Dipper or run a skill here.";
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
      <Bird size={36} />
      <p className="text-body font-semibold text-foreground">{TAB_TITLES[route.tab]}</p>
      <p className="max-w-64 text-caption text-fg-2">{subtitle}</p>
    </div>
  );
}

export function PhoneShell({ session, api, pathname }: PhoneShellProps): ReactNode {
  const route = phoneRouteOf(pathname);
  const online = useOnline();
  const unread = useUnreadCount(api, route.kind === "tab" && online);
  const [accountOpen, setAccountOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | undefined>(undefined);
  usePageTitle(route.kind === "tab" ? TAB_TITLES[route.tab] : "Open on a computer");

  if (route.kind === "handoff") {
    return <BiggerScreen />;
  }

  const handleSignOut = (): void => {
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

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <PhoneHeader
        tab={route.tab}
        initial={initialLetter(session)}
        onOpenAccount={() => {
          setSignOutError(undefined);
          setAccountOpen(true);
        }}
      />
      {online ? null : <OfflineNotice />}
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4">
        <PhoneTabPlaceholder route={route} />
      </main>
      <PhoneTabBar activeTab={route.tab} unread={unread} />
      {accountOpen ? (
        <AccountSheet
          session={session}
          signingOut={signingOut}
          signOutError={signOutError}
          onSignOut={handleSignOut}
          onClose={() => {
            setAccountOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
