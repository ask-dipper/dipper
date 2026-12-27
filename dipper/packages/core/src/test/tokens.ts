// A token store in memory, for tests of the commands that make, list, and revoke tokens, and of
// the access changes that revoke them.
import type { NewToken, TokenInfo, TokenStore } from "../access/tokens.ts";

/** A store in memory, which records the days each token was asked to last. */
export function memoryStore(): TokenStore & { readonly days: number[] } {
  const tokens: TokenInfo[] = [];
  const days: number[] = [];
  const remove = (keep: (token: TokenInfo) => boolean): number => {
    const before = tokens.length;
    tokens.splice(0, tokens.length, ...tokens.filter(keep));
    return before - tokens.length;
  };
  return {
    days,
    create: async (owner, name, life) => {
      days.push(life);
      const info = {
        id: `t${String(tokens.length + 1)}`,
        name,
        start: "dipper_abcde",
        owner,
        createdAt: "2026-11-18T12:00:00.000Z",
        expiresAt: "2026-12-18T12:00:00.000Z",
        lastUsedAt: null,
      };
      tokens.push(info);
      const created: NewToken = { ...info, token: "dipper_secret" };
      return Promise.resolve(created);
    },
    list: async (owner) =>
      Promise.resolve(tokens.filter((token) => owner === undefined || token.owner === owner)),
    revoke: async (id, owner) => {
      const ended = tokens.find(
        (token) => token.id === id && (owner === undefined || token.owner === owner),
      );
      remove((token) => token !== ended);
      return Promise.resolve(
        ended && {
          grant: "token",
          id,
          scopes: ["read"],
          expires: ended.expiresAt,
          person: ended.owner,
        },
      );
    },
    revokeAll: async (owner) =>
      Promise.resolve(remove((token) => token.owner.toLowerCase() !== owner.toLowerCase())),
  };
}
