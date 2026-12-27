// The open agent's part in shared chats (concept/chat.md#shared-chats): the streams people have
// open, the messages a stopped process left waiting, and what happens as an admin turns them off.
import { inTurn } from "@dipper/core";
import type { Watching } from "../chat/events.ts";
import { droppedOnClose, type Sink } from "./after-run.ts";
import { anyConversation, infoFor, type Store } from "./conversations.ts";
import type { Floor } from "./floor.ts";
import { waitingIn } from "./floor.ts";
import { closeForLeavers, closeShared } from "./members.ts";

/** How often Dipper looks whether shared chats were turned off, or someone left the workspace. */
const LOOK_EVERY_MS = 5000;

export interface SharedChats {
  /** Keeps the stream among those checked, and gives what stops it. */
  readonly watching: (watch: Watching) => () => Promise<void>;
  /** Takes note of a chat that is shared now. */
  readonly shared: (id: string) => Promise<void>;
  /** Ends the streams of people who lost access. */
  readonly check: () => Promise<void>;
  /** Acts on shared chats being on or off now. */
  readonly changed: () => Promise<void>;
  readonly stop: () => void;
}

/** Every chat that was ever shared. Read once, since looking through them all takes long. */
async function everShared(store: Store): Promise<Set<string>> {
  const found = new Set<string>();
  for (const id of store.ids.keys()) {
    if ((await infoFor(store, id))?.shared === true) {
      found.add(id);
    }
  }
  return found;
}

/** Goes on with what waited when the last process stopped. */
async function resumeWaiting(store: Store, ids: Iterable<string>, floor: Floor): Promise<void> {
  for (const id of ids) {
    const conversation = await anyConversation(store, id);
    if (conversation !== undefined && (await waitingIn(store, conversation)).length > 0) {
      floor.goOn(conversation);
    }
  }
}

export function sharedChats(store: Store, parts: Sink & { readonly floor: Floor }): SharedChats {
  const open = new Set<Watching>();
  const everyone = everShared(store);
  let on: boolean | undefined;
  let left: ReadonlySet<string> = new Set();
  const check = async (): Promise<void> => {
    await Promise.all([...open].map(async (watch) => watch.check()));
  };
  const look = async (): Promise<void> => {
    const ids = await everyone;
    const now = await store.workspace.sharing();
    if (now !== on) {
      if (!now) {
        await check();
        await closeShared(store, ids);
      }
      on = now;
    }
    left = await closeForLeavers(store, ids, left);
  };
  const changed = async (): Promise<void> => inTurn("shared-chats", undefined, look);
  const quietly = (work: Promise<void>): void => {
    work.catch((error: unknown) => {
      if (!droppedOnClose(error, parts.closed())) {
        parts.onError(error);
      }
    });
  };
  quietly(changed().then(async () => resumeWaiting(store, await everyone, parts.floor)));
  const timer = setInterval(() => {
    quietly(changed());
  }, LOOK_EVERY_MS);
  timer.unref();
  return {
    watching: (watch) => {
      open.add(watch);
      return async () => {
        open.delete(watch);
        await watch.stop();
      };
    },
    shared: async (id) => {
      (await everyone).add(id);
    },
    check,
    changed,
    stop: () => {
      clearInterval(timer);
    },
  };
}
