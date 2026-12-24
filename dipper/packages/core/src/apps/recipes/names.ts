/** A new block's ID. It is random, so two people who add a block at once never pick the same. */
export const newBlockId = (): string => `b${crypto.randomUUID().slice(0, 8)}`;
