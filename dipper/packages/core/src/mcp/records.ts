// The keys and sign-ins kept for MCP servers, opened and checked (concept/mcp-servers.md#sign-ins-and-keys).
// Each is kept with the address it is for, and counts for nothing once the server's address changes,
// so an edit to mcp.yaml can't send a key or a sign-in to another host.
import type { StoredOAuthClientInformation, StoredOAuthTokens } from "@modelcontextprotocol/client";
import Type, { type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import type { McpServer } from "./file.ts";
import { sharedProvider } from "./known.ts";
import type { Seal } from "./seal.ts";
import { WORKSPACE, type McpVault, type VaultRow } from "./vault.ts";

const OptionalText = Type.Optional(Type.String());

const Client = Type.Object({
  client_id: Type.String(),
  client_secret: OptionalText,
  client_secret_expires_at: Type.Optional(Type.Number()),
  token_endpoint_auth_method: OptionalText,
  issuer: OptionalText,
});

const Tokens = Type.Object({
  access_token: Type.String(),
  token_type: Type.String(),
  refresh_token: OptionalText,
  expires_in: Type.Optional(Type.Number()),
  scope: OptionalText,
  id_token: OptionalText,
  issuer: OptionalText,
});

const SignInRecord = Type.Object({
  url: Type.String(),
  /** The client the sign-in was made with, which alone can renew it. */
  client: Client,
  tokens: Tokens,
  /** Where the server describes its sign-in, when it says so only as it refuses a request. */
  metadataUrl: OptionalText,
  at: Type.String(),
});

const ClientRecord = Type.Object({
  url: Type.String(),
  redirectUrl: Type.String(),
  client: Client,
});

const SecretRecord = Type.Object({
  url: Type.String(),
  /** A shared key goes to the server itself, and a client secret only to its sign-in. */
  use: Type.Union([Type.Literal("key"), Type.Literal("client")]),
  secret: Type.String(),
  /** The client a client secret is for, which alone it is sent with. */
  clientId: OptionalText,
  /** The host a client secret may be sent to: the provider's, as the admin saw it. */
  provider: OptionalText,
  by: Type.String(),
  at: Type.String(),
});
export type SecretRecord = Static<typeof SecretRecord>;

export interface SignIn {
  readonly client: StoredOAuthClientInformation;
  readonly tokens: StoredOAuthTokens;
  readonly metadataUrl?: string | undefined;
  readonly at: string;
}

export interface McpRecords {
  readonly signIn: (server: McpServer, person: string) => Promise<SignIn | undefined>;
  readonly saveSignIn: (server: McpServer, person: string, signIn: SignIn) => Promise<void>;
  /** Saves a renewed sign-in, unless it was deleted meanwhile, as when the person lost access. */
  readonly renewSignIn: (server: McpServer, person: string, signIn: SignIn) => Promise<void>;
  /** How Dipper registered itself with the server's provider, for this redirect address. */
  readonly client: (
    server: McpServer,
    redirectUrl: string,
  ) => Promise<StoredOAuthClientInformation | undefined>;
  readonly saveClient: (
    server: McpServer,
    redirectUrl: string,
    client: StoredOAuthClientInformation,
  ) => Promise<void>;
  /** The shared key, or the secret of the client an admin registered: whichever the server uses. */
  readonly secret: (server: McpServer) => Promise<SecretRecord | undefined>;
  readonly saveSecret: (
    server: McpServer,
    saved: Pick<SecretRecord, "secret" | "by" | "at">,
  ) => Promise<void>;
  readonly removeSecret: (server: McpServer) => Promise<void>;
  /** Deletes every client secret the provider's servers share. */
  readonly removeShared: (provider: Provider) => Promise<void>;
  readonly remove: McpVault["remove"];
}

const useOf = (server: McpServer): SecretRecord["use"] =>
  server.signIn === "key" ? "key" : "client";

const clientOf = (server: McpServer): string | undefined =>
  useOf(server) === "client" ? server.clientId : undefined;

type Provider = NonNullable<ReturnType<typeof sharedProvider>>;

/** What rows shared by a provider's servers have for a server. No server's ID can hold an @. */
const sharedRows = (provider: Provider): string => `@${provider}`;

/**
 * Where a server's secret is kept, and the address it is for. One provider's servers that use the
 * same client share its secret, each at an address Dipper knows to be the provider's (known.ts).
 */
function secretPlace(server: McpServer): { readonly row: VaultRow; readonly url: string } {
  const provider = sharedProvider(server);
  return provider === undefined || server.clientId === undefined
    ? { row: { server: server.id, owner: WORKSPACE, kind: "secret" }, url: server.url }
    : {
        row: { server: sharedRows(provider), owner: `client:${server.clientId}`, kind: "secret" },
        url: sharedRows(provider),
      };
}

/** What a secret was saved for. It counts only while the server still has the same. */
const pick = ({ url, use, clientId }: SecretRecord) => ({ url, use, clientId });

const rowOf = (server: McpServer, kind: VaultRow["kind"], owner = WORKSPACE): VaultRow => ({
  server: server.id,
  owner,
  kind,
});

export function mcpRecords(vault: McpVault, seal: Seal): McpRecords {
  const read = async <T extends TSchema>(
    schema: T,
    row: VaultRow,
  ): Promise<Static<T> | undefined> => {
    const found = await vault.get(row);
    const text = found === undefined ? undefined : seal.open(row, found);
    const value: unknown = text === undefined ? undefined : JSON.parse(text);
    return Value.Check(schema, value) ? value : undefined;
  };
  const sealed = (row: VaultRow, schema: TSchema, value: unknown): string =>
    // Cleaned, so fields the provider adds aren't kept.
    seal.seal(row, JSON.stringify(Value.Clean(schema, structuredClone(value))));
  const write = async (row: VaultRow, schema: TSchema, value: unknown): Promise<void> => {
    await vault.set(row, sealed(row, schema, value));
  };
  return {
    signIn: async (server, person) => {
      const record = await read(SignInRecord, rowOf(server, "tokens", person));
      return record?.url === server.url ? record : undefined;
    },
    saveSignIn: async (server, person, signIn) => {
      const record = { url: server.url, ...signIn };
      await write(rowOf(server, "tokens", person), SignInRecord, record);
    },
    renewSignIn: async (server, person, signIn) => {
      const row = rowOf(server, "tokens", person);
      await vault.replace(row, sealed(row, SignInRecord, { url: server.url, ...signIn }));
    },
    client: async (server, redirectUrl) => {
      const record = await read(ClientRecord, rowOf(server, "client"));
      return record?.url === server.url && record.redirectUrl === redirectUrl
        ? record.client
        : undefined;
    },
    saveClient: async (server, redirectUrl, client) => {
      await write(rowOf(server, "client"), ClientRecord, { url: server.url, redirectUrl, client });
    },
    secret: async (server) => {
      const { row, url } = secretPlace(server);
      const record = await read(SecretRecord, row);
      const current = { url, use: useOf(server), clientId: clientOf(server) };
      return record !== undefined && Value.Equal(pick(record), current) ? record : undefined;
    },
    saveSecret: async (server, saved) => {
      const { row, url } = secretPlace(server);
      const clientId = clientOf(server);
      const record = {
        url,
        use: useOf(server),
        ...(clientId === undefined ? {} : { clientId }),
        ...saved,
      };
      await write(row, SecretRecord, record);
    },
    removeSecret: async (server) => vault.remove(secretPlace(server).row),
    removeShared: async (provider) => vault.remove({ server: sharedRows(provider) }),
    remove: vault.remove,
  };
}
