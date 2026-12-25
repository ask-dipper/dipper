// Tells whoever waits that a turn in a conversation ended, for as long as this process runs.

export interface TurnEnds {
  /** Resolves when the next turn in this conversation ends. */
  readonly next: (conversation: string) => Promise<void>;
  readonly ended: (conversation: string) => void;
}

export function turnEnds(): TurnEnds {
  const waited = new Map<string, PromiseWithResolvers<undefined>>();
  return {
    next: async (conversation) => {
      const wait = waited.get(conversation) ?? Promise.withResolvers<undefined>();
      waited.set(conversation, wait);
      await wait.promise;
    },
    ended: (conversation) => {
      waited.get(conversation)?.resolve(undefined);
      waited.delete(conversation);
    },
  };
}
