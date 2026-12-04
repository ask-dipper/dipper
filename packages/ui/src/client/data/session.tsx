// The session the whole page draws from. main.tsx loads it once and holds it here, so a page that
// changes who the person is, such as Profile saving a name, hands over the session the server sent
// back, and the top bar and every page show it without loading the app again.
import { createContext, useContext, useState, type ReactNode } from "react";
import type { Session } from "../api.ts";

/** Outside a LiveSession, such as a page drawn alone in a test or story, a new session goes nowhere. */
const UpdateContext = createContext<(session: Session) => void>(() => undefined);

interface LiveSessionProps {
  /** The session the page loaded with. */
  readonly initial: Session;
  readonly children: (session: Session) => ReactNode;
}

/** Holds the session, starting from `initial`, and draws `children` with the newest one. */
export function LiveSession({ initial, children }: LiveSessionProps): ReactNode {
  const [session, setSession] = useState(initial);
  return <UpdateContext.Provider value={setSession}>{children(session)}</UpdateContext.Provider>;
}

/** Replaces the session the page draws from, with one the server just sent. */
export function useSessionUpdate(): (session: Session) => void {
  return useContext(UpdateContext);
}
