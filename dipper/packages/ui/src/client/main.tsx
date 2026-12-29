// The browser app: the shell with the page its address names (routes.tsx), or the sign-in
// page for someone who hasn't signed in. An MCP client sends people to /connect to sign in and
// allow it.
import "@fontsource-variable/plus-jakarta-sans";
import { Dipping } from "./states/dipping.tsx";
import { useMemo, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { api, type Session } from "./api.ts";
import { endEarlyReads } from "./browser/early-reads.ts";
import { PHONE } from "./browser/page-start.ts";
import { useBrowserSession } from "./browser/session.ts";
import { showTabIcon } from "./brand/tab-icon.ts";
import { chatApi } from "./chat/chat-api.ts";
import { Loaded } from "./states/loaded.tsx";
import { useLoad } from "./data/load.ts";
import { LiveSession } from "./data/session.tsx";
import { usePathname } from "./navigation/router.tsx";
import { PhoneShell } from "./phone/phone-shell.tsx";
import { appRoutes, authPage, phoneInboxPage } from "./routes.tsx";
import { Shell } from "./shell/shell.tsx";
import { SignedOutPrompt } from "./states/signed-out.tsx";
import "./styles.css";
import { startAccent } from "./theme/accent.ts";
import { startMode } from "./theme/mode.ts";

export function Root(): ReactNode {
  const pathname = usePathname();
  // A narrow desktop window isn't a phone.
  const phone = PHONE.test(window.navigator.userAgent);
  const load = useLoad(api.session);
  // The session is loaded once, then kept live, so a name saved on Profile reaches the top bar.
  return (
    <Loaded load={load} skeleton={<Dipping standalone label="Opening Dipper…" />}>
      {(loaded) => (
        <LiveSession initial={loaded} reload={api.session}>
          {(session) => <Page session={session} pathname={pathname} phone={phone} />}
        </LiveSession>
      )}
    </Loaded>
  );
}

function Page({
  session,
  pathname,
  phone,
}: {
  readonly session: Session;
  readonly pathname: string;
  readonly phone: boolean;
}) {
  useBrowserSession(api, session);
  const routes = useMemo(() => appRoutes(session, chatApi), [session]);
  const gated = authPage(api, session, pathname);
  if (gated !== undefined) {
    return gated;
  }
  if (phone) {
    return (
      <>
        <PhoneShell
          session={session}
          api={api}
          chat={chatApi}
          pathname={pathname}
          renderInbox={(itemId) => phoneInboxPage(session, itemId)}
        />
        <SignedOutPrompt api={api} methods={session.methods} />
      </>
    );
  }
  return (
    <>
      <Shell session={session} api={api} routes={routes} chat={chatApi} />
      <SignedOutPrompt api={api} methods={session.methods} />
    </>
  );
}

/** How soon after a reload a missing file means the reload didn't help. */
const RELOAD_SETTLE_MS = 10_000;

/**
 * Pages load the first time they open (routes.tsx). After a deploy, this tab's old build
 * asks for files the server no longer has, so load the page again, on the new build. A file still
 * missing just after a reload is really missing, so the page doesn't try again and can't loop.
 */
function reloadOnStaleBuild(): void {
  window.addEventListener("vite:preloadError", () => {
    const [opened] = performance.getEntriesByType("navigation");
    const justReloaded =
      opened instanceof PerformanceNavigationTiming &&
      opened.type === "reload" &&
      performance.now() < RELOAD_SETTLE_MS;
    if (!justReloaded) {
      window.location.reload();
    }
  });
}

const root = document.getElementById("root");
if (root !== null) {
  reloadOnStaleBuild();
  endEarlyReads();
  startMode();
  // The tab icon can't read the page's CSS, so it is drawn again in each new accent.
  startAccent(showTabIcon);
  createRoot(root).render(<Root />);
}
