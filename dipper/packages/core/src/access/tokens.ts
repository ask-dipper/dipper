// Personal API tokens (concept/external-mcp.md): what the token commands return, and the store
// they keep tokens in. Sign-in owns the tokens, so the web server hands its store to commands.
import Type, { type Static } from "typebox";
import type { GrantDetails } from "./grants.ts";

/** How many days a new token lasts. Whoever makes it picks one. */
export const TokenDays = Type.Union([Type.Literal(7), Type.Literal(30), Type.Literal(90)], {
  description: "How many days the token lasts: 7, 30, or 90.",
});
export type TokenDays = Static<typeof TokenDays>;

/** A token as a list shows it. Dipper keeps only a hash of the token and its first characters. */
export const TokenInfo = Type.Object({
  id: Type.String(),
  name: Type.String(),
  /** The token's first characters, which tell tokens apart. */
  start: Type.String(),
  /** The email of the person the token acts as. */
  owner: Type.String(),
  createdAt: Type.String(),
  expiresAt: Type.String(),
  /** When a request last used the token, or null if none has. */
  lastUsedAt: Type.Union([Type.String(), Type.Null()]),
});
export type TokenInfo = Static<typeof TokenInfo>;

/** A new token, with the token itself, which nobody sees again. */
export const NewToken = Type.Object({ ...TokenInfo.properties, token: Type.String() });
export type NewToken = Static<typeof NewToken>;

/** The ID of the token token.revoke revoked. */
export const RevokedToken = Type.Object({ id: Type.String() });

/** Where tokens live. Times are ISO 8601 strings. */
export interface TokenStore {
  /** Makes a token that acts as the person with this email. */
  readonly create: (owner: string, name: string, days: TokenDays) => Promise<NewToken>;
  /** The owner's tokens, or everyone's without an owner. */
  readonly list: (owner?: string) => Promise<TokenInfo[]>;
  /** Deletes the token if it exists and, given an owner, is theirs. Returns what ended, if anything. */
  readonly revoke: (id: string, owner?: string) => Promise<GrantDetails | undefined>;
  /**
   * Ends sessions, revokes app grants and deletes API tokens when access.yaml stops or starts
   * listing the person. Returns the number of API tokens removed.
   */
  readonly revokeAll: (owner: string) => Promise<number>;
}
