// Counts of changes that pages follow, so one part of the app can tell another to read again.
// The chat reports each when the agent runs a command that makes such a change.
import { store } from "./store.ts";

/** A way to say a change happened, and how many there have been since the page loaded. */
function changeSignal(): {
  readonly report: () => void;
  readonly useChanges: () => number;
} {
  const changes = store(0);
  return {
    report: () => {
      changes.set(changes.get() + 1);
    },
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

/** An agent opened a page, even if the address stayed the same. Restore the chat popup. */
export const { report: reportPageOpened, useChanges: usePageOpens } = changeSignal();

/** An inbox item changed, including the badge in the top bar. */
export const { report: reportInboxChanged, useChanges: useInboxChanges } = changeSignal();

/** A routine was created, updated, paused, resumed, removed, or changed grants. */
export const { report: reportRoutinesChanged, useChanges: useRoutinesChanges } = changeSignal();

/**
 * Any command that changes something ran, so everything the page loaded with useLoad, and the
 * pins, are read again: an app's icon on the Apps page, an alert in its list, a pin on Home.
 */
export const { report: reportWrote, useChanges: useWrites } = changeSignal();

/** The server refused a chat call because chat went off, so the shell asks again whether it is on. */
export const { report: reportChatRefused, useChanges: useChatRefusals } = changeSignal();

/**
 * A chat's run ended, so the month's AI spend went up. Only a page that shows the spend follows
 * it: a run that changed nothing else is no reason for every page to read again.
 */
export const { report: reportAnswered, useChanges: useAnswers } = changeSignal();

/** The person picked how technical Dipper's words are, in Settings or by asking in chat. */
export const { report: reportFluencyChanged, useChanges: useFluencyChanges } = changeSignal();
