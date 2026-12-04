// A conversation's thumbs up and down (concept/chat.md#feedback): the ratings the person has
// sent, and how one is sent. The dock provides them; answers drawn without a dock, as in a story,
// offer no rating.
import type { Rating } from "@dipper/core/browser";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ChatApi } from "./chat-api.ts";

export interface FeedbackTools {
  /** The person's ratings, by the answer's place among the conversation's answers. */
  readonly ratings: ReadonlyMap<number, Rating>;
  /** Sends a rating with its comment. Left out, answers can't be rated. */
  readonly rate?: ((answer: number, rating: Rating, comment: string) => Promise<void>) | undefined;
}

const NONE: FeedbackTools = { ratings: new Map() };
const FeedbackContext = createContext<FeedbackTools>(NONE);
export const FeedbackProvider = FeedbackContext.Provider;

export function useFeedback(): FeedbackTools {
  return useContext(FeedbackContext);
}

interface RatingScope {
  readonly conversation: string | undefined;
  readonly read: ChatApi["ratings"];
  readonly send: ChatApi["rate"];
}

function clearAttempt(latest: Map<number, symbol>, answer: number, attempt: symbol): void {
  if (latest.get(answer) === attempt) {
    latest.delete(answer);
  }
}

interface Kept {
  readonly scope: RatingScope;
  readonly ratings: ReadonlyMap<number, Rating>;
}

function keptIn(before: Kept | undefined, scope: RatingScope): ReadonlyMap<number, Rating> {
  return before?.scope === scope ? before.ratings : NONE.ratings;
}

/**
 * The open conversation's ratings, read once it opens, and each one sent since. Ratings that
 * can't be read show as none: the answers can still be rated.
 */
export function useConversationFeedback(
  api: ChatApi,
  conversation: string | undefined,
): FeedbackTools {
  const [kept, setKept] = useState<Kept>();
  const { ratings: read, rate: send } = api;
  const scope = useMemo(() => ({ conversation, read, send }), [conversation, read, send]);
  const current = useRef<{ scope: RatingScope; latest: Map<number, symbol> }>(undefined);
  useLayoutEffect(() => {
    current.current = { scope, latest: new Map() };
    return () => {
      current.current = undefined;
    };
  }, [scope]);
  useEffect(() => {
    if (scope.conversation === undefined) {
      return;
    }
    const reading = current.current;
    void scope.read(scope.conversation).then(
      (rated) => {
        if (current.current === reading) {
          const sent = new Map(rated.map(({ answer, rating }) => [answer, rating]));
          setKept((before) => ({
            scope,
            // One sent while these were read is newer than what was read.
            ratings: new Map([...sent, ...keptIn(before, scope)]),
          }));
        }
      },
      () => undefined,
    );
  }, [scope]);
  const rate = useCallback(
    async (answer: number, rating: Rating, comment: string): Promise<void> => {
      const active = current.current;
      if (scope.conversation === undefined || active?.scope !== scope) {
        return;
      }
      const attempt = Symbol();
      active.latest.set(answer, attempt);
      try {
        await scope.send(scope.conversation, answer, { rating, comment });
        if (current.current === active && active.latest.get(answer) === attempt) {
          setKept((before) => ({
            scope,
            ratings: new Map([...keptIn(before, scope), [answer, rating]]),
          }));
        }
      } finally {
        clearAttempt(active.latest, answer, attempt);
      }
    },
    [scope],
  );
  return useMemo(() => {
    const ratings = keptIn(kept, scope);
    return scope.conversation === undefined ? { ratings } : { ratings, rate };
  }, [kept, scope, rate]);
}
