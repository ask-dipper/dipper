// A browser shares a session cookie between tabs. Each page owns its own data and open chat,
// so replace the whole document when the account changes. No account details cross the channel.
import { useEffect } from "react";
import type { Api, Session } from "../api.ts";
import { useSignedOut } from "../states/sign-in-ended.ts";
import { forgetCookie } from "./stored.ts";

let channel: BroadcastChannel | undefined;

/** Only after Better Auth confirms the sign-out. The next page starts with no picker or inputs. */
export function finishSignOut(): void {
  forgetCookie("dipper_as");
  channel?.postMessage("signed-out");
  window.location.replace("/");
}

/** The focus check below also works in browsers without cross-tab messaging. */
function openChannel(): BroadcastChannel | undefined {
  try {
    return typeof BroadcastChannel === "undefined"
      ? undefined
      : new BroadcastChannel("dipper.session");
  } catch (error) {
    if (error instanceof DOMException && error.name === "SecurityError") {
      return undefined;
    }
    throw error;
  }
}

/** A frozen page misses sign-out messages. Keep its old contents hidden until it reloads. */
function leaving(event: PageTransitionEvent): void {
  if (event.persisted) {
    document.body.hidden = true;
  }
}

function restored(event: PageTransitionEvent): void {
  if (event.persisted) {
    window.location.reload();
  }
}

/** Where `dipper login` sends someone to allow the CLI. */
export const DEVICE_PATH = "/connect/device";

/** Only these pages sign in and authorize an external MCP client or the CLI. */
export function isConnectPath(pathname: string): boolean {
  return pathname === "/connect" || pathname === "/connect/allow" || pathname === DEVICE_PATH;
}

function followsSignIn({ signedIn, current, methods }: Session): boolean {
  // A one-use MCP request resumes in the tab that followed the link. Pickers and headless
  // renders have a current person without a browser sign-in.
  return (
    signedIn || (current === null && methods.length > 0 && !isConnectPath(window.location.pathname))
  );
}

/** A link may open in another tab. Only the server can confirm who signed in there. */
export function useBrowserSession(api: Pick<Api, "session">, session: Session): void {
  const ended = useSignedOut();
  useEffect(() => {
    if (!followsSignIn(session)) {
      return undefined;
    }
    const tab = openChannel();
    channel = tab;
    let live = true;
    const check = () => {
      void api.session().then(
        (next) => {
          if (
            live &&
            (next.signedIn !== session.signedIn ||
              (!session.picked && next.current !== session.current) ||
              (ended && next.signedIn))
          ) {
            window.location.reload();
          }
        },
        () => {
          // A failed connection says nothing about the session. Retry on the next focus.
        },
      );
    };
    const receive = ({ data }: MessageEvent<unknown>) => {
      if (data === "signed-out" && session.signedIn) {
        window.location.replace("/");
      } else if (data === "signed-in") {
        check();
      }
    };
    tab?.addEventListener("message", receive);
    if (session.signedIn && !ended) {
      tab?.postMessage("signed-in");
    }
    window.addEventListener("focus", check);
    window.addEventListener("pagehide", leaving);
    window.addEventListener("pageshow", restored);
    return () => {
      live = false;
      window.removeEventListener("pagehide", leaving);
      window.removeEventListener("pageshow", restored);
      window.removeEventListener("focus", check);
      tab?.close();
      channel = undefined;
    };
  }, [api, session, ended]);
}
