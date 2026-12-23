// Counts of changes that pages follow, so one part of the app can tell another to read again.
// The chat reports each when the agent runs a command that makes such a change.
import { store } from "./store.ts";

/** A way to say a change happened, and how many there have been since the page loaded. */
function changeSignal(): {
  readonly report: () => void;
  readonly subscribe: (listener: () => void) => () => void;
  readonly useChanges: () => number;
} {
  const changes = store(0);
  return {
    report: () => {
      changes.set(changes.get() + 1);
    },
    subscribe: changes.subscribe,
    useChanges: changes.use,
  };
}

/**
 * An event was added, changed, or removed, so open charts ask for their markers again
 * (concept/business-context.md#what-uses-them).
 */
export const { report: reportEventsChanged, useChanges: useEventsChanges } = changeSignal();

/**
 * A command ran that may have changed an app's draft, such as an edit, a publish, or a discard, so
 * an open app's page reads the draft again (concept/edit-lifecycle.md#app-drafts).
 */
export const { report: reportDraftChanged, useChanges: useDraftChanges } = changeSignal();

/** A command ran that may have changed a hub or its draft. */
export const { report: reportHubChanged, useChanges: useHubChanges } = changeSignal();

/** A routine was created, updated, paused, resumed, removed, or changed grants. */
export const { report: reportRoutinesChanged, subscribe: subscribeRoutinesChanged } =
  changeSignal();

/**
 * Any command that changes something ran, so everything the page loaded with useLoad, and the
 * pins, are read again: an app's icon on the Apps page, an alert in its list, a pin on Home.
 */
export const { report: reportWrote, useChanges: useWrites } = changeSignal();

/** An admin changed the workspace's chat, so the page asks again whether there is one. */
export const {
  report: reportChatChanged,
  subscribe: subscribeChatChanged,
  useChanges: useChatChanges,
} = changeSignal();
