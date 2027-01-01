// Commands for Settings' AI and API keys page (concept/settings.md#workspace) and the limits on the
// Usage page. api.ts passes its own `run` here so fetch stays in api.ts alone. A key goes to the
// server in a command's body and never comes back.
import {
  AddedSource,
  AiKeySaved,
  AiModelList,
  type AiModelsInput,
  AiModelTested,
  type AiProviderInput,
  AiSettings,
  ApiAnswer,
  ConnectionChanged,
  type ConnectionKeyForm,
  ConnectionList,
  HistoryStarted,
  KeyChecked,
  KeyForm,
  LoadStarted,
  SourceKeyList,
  SourceList,
  type UsageLimitsInput,
  UsageStatus,
} from "@dipper/core/browser";
import Type, { type Static } from "typebox";
import type { Run } from "./stack-api.ts";

/** A key for one provider, with the address the form showed. */
interface NewAiKey {
  readonly provider: string;
  readonly key: string;
  readonly baseUrl: string;
}

/** A source's key by the source's name, and by the connection's when it has named ones. */
const keyOf = (source: string, connection: string | undefined): object => ({
  source,
  ...(connection === undefined ? {} : { connection }),
});

/** An outside API to save, with its key, and whether it takes the place of a saved one. */
export interface NewConnection {
  readonly connection: string;
  readonly title: string;
  readonly url: string;
  readonly header: string;
  /** Other headers every request carries. */
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly reads: readonly string[];
  /** Whether its key makes changes. Otherwise it only reads. */
  readonly changes: boolean;
  readonly key: string;
  readonly replace: boolean;
}

const SHARING = "chat.sharing";
const INSTRUCTIONS = "instructions";
const InstructionsSetting = Type.Object({ value: Type.Optional(Type.String()) });
const SharingSetting = Type.Object({ value: Type.Optional(Type.Boolean()) });

/** The workspace's settings this page changes with no command of their own. */
function settingCommands(run: Run) {
  return {
    /** Whether people can invite coworkers into their chats. */
    getChatSharing: async (): Promise<boolean> =>
      (await run("settings.get", { key: SHARING }, SharingSetting)).value ?? true,
    setChatSharing: async (on: boolean): Promise<unknown> =>
      run("settings.set", { settings: { [SHARING]: on } }, Type.Unknown()),
    /** How every app must be changed. */
    getWorkspaceInstructions: async (): Promise<{ readonly text: string | undefined }> => ({
      text: (await run("settings.get", { key: INSTRUCTIONS }, InstructionsSetting)).value,
    }),
    setWorkspaceInstructions: async (text: string | null): Promise<unknown> =>
      run("settings.set", { settings: { [INSTRUCTIONS]: text } }, Type.Unknown()),
  };
}

function buildAiCommands(run: Run) {
  return {
    /** The models, providers, and where each key comes from. Never a key. */
    getAiSettings: async (): Promise<AiSettings> => run("ai.settings.get", {}, AiSettings),
    ...settingCommands(run),
    /** What a provider offers, asked with its key. */
    listAiModels: async (provider: string): Promise<AiModelList> =>
      run("ai.model.list", { provider }, AiModelList),
    /** Checks the key with the provider, then keeps it. */
    setAiKey: async (key: NewAiKey): Promise<AiKeySaved> => run("ai.key.set", key, AiKeySaved),
    removeAiKey: async (provider: string): Promise<unknown> =>
      run("ai.key.remove", { provider }, Type.Unknown()),
    saveAiProvider: async (provider: AiProviderInput): Promise<unknown> =>
      run("ai.provider.save", provider, Type.Unknown()),
    removeAiProvider: async (id: string): Promise<unknown> =>
      run("ai.provider.remove", { id }, Type.Unknown()),
    setAiModels: async (change: AiModelsInput): Promise<AiSettings> =>
      run("ai.models.set", change, AiSettings),
    /** Asks the model one tiny question, and says how long it took and what it cost. */
    testAiModel: async (model: string): Promise<AiModelTested> =>
      run("ai.model.test", { model }, AiModelTested),
    setUsageLimits: async (change: UsageLimitsInput): Promise<UsageStatus> =>
      run("usage.limits.set", change, UsageStatus),
    /** Every connection with where its key stands, and the sources a key can be added for. */
    listSourceKeys: async (): Promise<SourceKeyList> => run("source.key.list", {}, SourceKeyList),
    /** The fields of a source's key and the hosts it goes to. */
    getSourceKeyForm: async (source: string, connection?: string): Promise<KeyForm> =>
      run("source.key.form", keyOf(source, connection), KeyForm),
    removeSourceKey: async (source: string, connection?: string): Promise<unknown> =>
      run("source.key.remove", keyOf(source, connection), Type.Unknown()),
    /** Tests a saved key for the data chosen, or goes on waiting for the test that is `run`. */
    checkSourceKey: async (
      source: string,
      choices: readonly string[],
      waiting?: string,
    ): Promise<KeyChecked> =>
      run("source.key.check", { source, choices, run: waiting }, KeyChecked),
    /** The library's sources, and which are on, for developers. */
    listSources: async (): Promise<SourceList> => run("source.list", {}, SourceList),
    /** Turns a source on, with its schedule off. Answers with its load once Dagster has it. */
    turnOnSource: async (source: string, historyStart?: string): Promise<AddedSource> =>
      run("source.add", { source, historyStart }, AddedSource),
    /** Loads a source that is read whole each run. */
    loadSource: async (load: string): Promise<Static<typeof LoadStarted>> =>
      run("load.start", { load }, LoadStarted),
    /** Loads every day of a source kept by day that isn't loaded yet. */
    loadSourceDays: async (load: string): Promise<HistoryStarted> =>
      run("load.history.start", { load }, HistoryStarted),
    /** What people call a source's connection. null takes the name away. */
    nameSourceConnection: async (
      source: string,
      connection: string,
      name: string | null,
    ): Promise<unknown> =>
      run("source.connection.name.set", { source, connection, name }, Type.Unknown()),
    /** The outside APIs functions reach. Never a key. */
    listConnections: async (): Promise<ConnectionList> =>
      run("connection.list", {}, ConnectionList),
    saveConnection: async (connection: NewConnection): Promise<unknown> =>
      run("connection.save", connection, ConnectionChanged),
    /** Sends the one read a key's form names, with the key just saved. */
    tryConnection: async ({ id, try: { path, params } }: ConnectionKeyForm): Promise<ApiAnswer> =>
      run("connection.request", { connection: id, path, params }, ApiAnswer),
    removeConnection: async (connection: string): Promise<unknown> =>
      run("connection.remove", { connection }, ConnectionChanged),
  };
}

export type AiCommands = ReturnType<typeof buildAiCommands>;

/** Builds the commands over api.ts's `run`. */
export const aiCommands = (run: Run): AiCommands => buildAiCommands(run);
