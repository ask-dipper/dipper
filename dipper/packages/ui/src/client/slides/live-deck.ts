// A deck that saves live, on its page (concept/slides.md#saving): the saved deck as the page last
// heard it, and the person's own saves, one after another.
import type { AppEditOp, LiveApp, SavedDeck, SeenDeck, Slides } from "@dipper/core/browser";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Api } from "../api.ts";
import { errorMessage } from "../data/load.ts";
import { isUnreachable } from "../response.ts";
import { sameJson } from "./deck-diff.ts";
import type { SaveDeckEdits } from "./use-deck-edits.ts";

export type LiveDeckApi = Pick<Api, "editDeck">;
type DeckApp = LiveApp & { readonly slides: Slides };

/** How the person's own changes stand, as the page says it. */
export interface Saving {
  readonly busy: boolean;
  /** Why the last change wasn't saved. */
  readonly problem?: string | undefined;
}

export interface LiveDeck {
  readonly app: DeckApp;
  readonly saving: Saving;
  readonly edit: SaveDeckEdits;
  /** The newest deck the page has heard of. */
  readonly newest: () => Slides;
  /** The revision the page shows, which a read names to hear only of another. */
  readonly seen: () => string | undefined;
  /** Called as a read starts, for what takes the deck it answers with. */
  readonly reading: () => (deck: SeenDeck | undefined) => void;
}

/** How long after a save that couldn't reach the server it is tried again. */
const RETRY_MS = 3000;

const wait = async (ms: number): Promise<void> =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

function useOpen(): () => boolean {
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  return useCallback(() => open.current, []);
}

/** Runs each save after the one before it. One that can't reach the server is tried until it does. */
function useSaving(api: LiveDeckApi, id: string, keep: (saved: SavedDeck) => void) {
  const [saving, setSaving] = useState<Saving>({ busy: false });
  const last = useRef(Promise.resolve());
  const waiting = useRef(0);
  /** Goes up as a save starts and ends, so a read that overlaps one is not taken. */
  const turn = useRef(0);
  const isOpen = useOpen();
  const edit = useCallback<SaveDeckEdits>(
    async (ops: readonly AppEditOp[]) => {
      const send = async (): Promise<void> => {
        try {
          keep(await api.editDeck(id, ops));
        } catch (error) {
          if (!isUnreachable(error) || !isOpen()) {
            throw error;
          }
          setSaving({ busy: true, problem: "Couldn’t save. Trying again…" });
          await wait(RETRY_MS);
          await send();
        }
      };
      const save = async (): Promise<void> => {
        setSaving({ busy: true });
        try {
          await send();
          setSaving({ busy: waiting.current > 1 });
        } catch (error) {
          setSaving({ busy: waiting.current > 1, problem: errorMessage(error) });
        }
        waiting.current -= 1;
        turn.current += 1;
      };
      waiting.current += 1;
      turn.current += 1;
      // The first is sent at once, so a page that closes still sends it.
      last.current = waiting.current === 1 ? save() : last.current.then(save);
      return last.current;
    },
    [api, id, keep, isOpen],
  );
  return { saving, edit, turn };
}

export function useLiveDeck(
  api: LiveDeckApi,
  opened: DeckApp,
  onApp: (app: LiveApp) => void,
): LiveDeck {
  const [app, setApp] = useState(opened);
  const held = useRef<{ app: DeckApp; revision?: string }>({ app: opened });
  const show = useCallback(
    (next: LiveApp, revision?: string) => {
      const { slides } = next;
      if (slides === undefined) {
        return;
      }
      if (sameJson(next, held.current.app)) {
        held.current = { app: held.current.app, ...(revision === undefined ? {} : { revision }) };
        return;
      }
      const deck = { ...next, slides };
      held.current = { app: deck, ...(revision === undefined ? {} : { revision }) };
      setApp(deck);
      onApp(next);
    },
    [onApp],
  );
  const keep = useCallback(
    ({ app: { archived: _archived, ...saved }, can }: SavedDeck) => {
      show({ ...saved, can });
    },
    [show],
  );
  const { saving, edit, turn } = useSaving(api, opened.id, keep);
  const reading = useCallback<LiveDeck["reading"]>(() => {
    const before = turn.current;
    return (deck) => {
      if (deck !== undefined && turn.current === before) {
        show(deck.app, deck.revision);
      }
    };
  }, [show, turn]);
  const newest = useCallback(() => held.current.app.slides, []);
  const seen = useCallback(() => held.current.revision, []);
  return useMemo(
    () => ({ app, saving, edit, newest, seen, reading }),
    [app, saving, edit, newest, seen, reading],
  );
}
