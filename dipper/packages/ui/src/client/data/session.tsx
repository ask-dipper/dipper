// The session the whole page draws from. main.tsx loads it once and holds it here, so a page that
// changes who the person is, such as Profile saving a name, hands over the session the server sent
// back, and the top bar and every page show it without loading the app again. It also sets how
// technical the page's words are, and reads the session again when the person changes that.
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "../api.ts";
import { LevelProvider } from "../wording/level.tsx";
import { useFluencyChanges } from "./change-signal.ts";

/** Outside a LiveSession, such as a page drawn alone in a test or story, a new session goes nowhere. */
const UpdateContext = createContext<(session: Session) => void>(() => undefined);

interface LiveSessionProps {
  /** The session the page loaded with. */
  readonly initial: Session;
  /** Reads the session again, after the person picks how technical the words are. */
  readonly reload: () => Promise<Session>;
  readonly children: (session: Session) => ReactNode;
}

/** Holds the session, starting from `initial`, and draws `children` with the newest one. */
export function LiveSession({ initial, reload, children }: LiveSessionProps): ReactNode {
  const [session, setSession] = useState(initial);
  const changes = useFluencyChanges();
  useEffect(() => {
    let current = true;
    if (changes > 0) {
      reload().then(
        (next) => {
          if (current) {
            setSession(next);
          }
        },
        // The choice is saved either way. The words follow it the next time the page loads.
        () => undefined,
      );
    }
    return () => {
      current = false;
    };
  }, [changes, reload]);
  return (
    <UpdateContext.Provider value={setSession}>
      <LevelProvider value={session.fluency}>{children(session)}</LevelProvider>
    </UpdateContext.Provider>
  );
}

/** Replaces the session the page draws from, with one the server just sent. */
export function useSessionUpdate(): (session: Session) => void {
  return useContext(UpdateContext);
}
