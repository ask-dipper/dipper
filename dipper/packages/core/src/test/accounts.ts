// Accounts in memory, for tests of the commands that read and end sign-ins and connected apps.
import type { AccountStore, ConnectionInfo, StoredSession } from "../access/accounts.ts";
import { knownScopes } from "../access/grants.ts";

export const SAMS_BROWSER: StoredSession = {
  id: "s1",
  kind: "browser",
  device: "Chrome on macOS",
  write: true,
  owner: "sam@acme.com",
  signedInAt: "2026-11-16T12:00:00.000Z",
  lastUsedAt: "2026-11-18T12:00:00.000Z",
  expiresAt: "2026-11-25T12:00:00.000Z",
};

export const SAMS_CLAUDE: ConnectionInfo = {
  id: "c1",
  app: "Claude",
  site: "claude.ai",
  owner: "sam@acme.com",
  scopes: ["read", "write", "offline_access"],
  grantedAt: "2026-11-10T12:00:00.000Z",
  lastUsedAt: "2026-11-18T11:00:00.000Z",
};

interface Owned {
  readonly id: string;
  readonly owner: string;
}

/** Sam and Maya, each signed in to one browser with one connected app. Nobody else has signed in. */
export function memoryAccounts(): AccountStore {
  const names = new Map([
    ["sam@acme.com", "Sam"],
    ["maya@acme.com", "Maya"],
  ]);
  let sessions = [SAMS_BROWSER, { ...SAMS_BROWSER, id: "s2", owner: "maya@acme.com" }];
  let connections = [SAMS_CLAUDE, { ...SAMS_CLAUDE, id: "c2", owner: "maya@acme.com" }];
  const owned = <T extends Owned>(rows: T[], owner?: string): T[] =>
    rows.filter((row) => owner === undefined || row.owner === owner);
  return {
    profile: async (email) => {
      const name = names.get(email);
      return Promise.resolve(name === undefined ? undefined : { name });
    },
    rename: async (email, name) => {
      const known = names.has(email);
      if (known) {
        names.set(email, name);
      }
      return Promise.resolve(known);
    },
    connections: async (owner) => Promise.resolve(owned(connections, owner)),
    disconnect: async (id, owner) => {
      const ended = owned(connections, owner).find((row) => row.id === id);
      connections = connections.filter((row) => row !== ended);
      return Promise.resolve(
        ended && { grant: "app", id, scopes: knownScopes(ended.scopes), person: ended.owner },
      );
    },
    sessions: async (owner) => Promise.resolve(owned(sessions, owner)),
    endSession: async (id, owner) => {
      const ended = owned(sessions, owner).find((row) => row.id === id);
      sessions = sessions.filter((row) => row !== ended);
      return Promise.resolve(
        ended && { grant: ended.kind, id, expires: ended.expiresAt, person: ended.owner },
      );
    },
  };
}
