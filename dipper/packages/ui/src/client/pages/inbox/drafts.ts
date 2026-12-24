import type { InboxAttachment, InboxProposal } from "@dipper/core/browser";
import { pendingActions } from "../../data/action.ts";
import { store } from "../../data/store.ts";

export interface Draft {
  readonly text: string;
  readonly attachments: InboxAttachment[];
  readonly request?: InboxProposal | undefined;
  readonly kept?: string[];
  readonly dismissed?: string | undefined;
  readonly audience?: string[] | undefined;
}
export const EMPTY: Draft = { text: "", attachments: [] };

interface Heading {
  readonly subject: string;
  readonly to: string[];
  readonly search: string;
}
export interface InboxDrafts {
  readonly useHeading: () => Heading;
  readonly address: (patch: Partial<Heading>) => void;
  readonly useMessage: (key: string) => {
    readonly draft: Draft;
    readonly save: (draft: Draft) => void;
    readonly sending: boolean;
    readonly send: (work: () => Promise<void>) => Promise<void>;
  };
}
const initial: Heading = { subject: "", to: [], search: "" };

// One set per person while Inbox is mounted. No browser storage, cross-account
// state, or saved confirmations. A returning reply still checks the audience.
export function inboxDrafts(): InboxDrafts {
  const heading = store(initial);
  const bodies = store(new Map<string, Draft>());
  const pending = pendingActions();
  const save = (key: string, draft: Draft) => {
    const changes = new Map(bodies.get());
    if (draft === EMPTY) {
      changes.delete(key);
    } else {
      changes.set(key, draft);
    }
    bodies.set(changes);
  };
  return {
    useHeading: heading.use,
    address: (patch: Partial<Heading>) => {
      heading.set({ ...heading.get(), ...patch });
    },
    useMessage: (key: string) => ({
      draft: bodies.use().get(key) ?? EMPTY,
      save: (draft: Draft) => {
        save(key, draft);
      },
      sending: pending.use().has(key),
      send: async (work: () => Promise<void>) =>
        pending.run(key, async () => {
          await work();
          save(key, EMPTY);
          if (key === "new") {
            heading.set(initial);
          }
        }),
    }),
  };
}
