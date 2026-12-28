// The members of stores and of a command's ports (packages/core/src/command.ts) that only read.
// Every other member counts as a change, so a new one does until it is listed here.

const BY_OWNER: Readonly<Record<string, readonly string[]>> = {
  // Kept in the database.
  AccountStore: ["profile"],
  BrandContextStore: ["history", "latest"],
  AlertStore: ["get", "list", "runs"],
  CustomAppStateStore: ["findRecords", "getPreference", "getRecord"],
  DiscoveryStore: ["consent", "suggestions"],
  EventStore: ["authority", "list"],
  FeedbackStore: ["rated", "review"],
  FluencyStore: ["get"],
  HomeMetricStore: ["all", "get", "getRange"],
  HomeMirror: ["close", "get", "refreshedAt"],
  McpChoiceStore: ["list"],
  MemoryStore: ["get", "list", "receipt"],
  Keychain: ["get", "list"],
  NoteStore: ["find"],
  PinStore: ["list"],
  RoutineStore: ["get", "list", "runs", "waiting"],
  TokenStore: ["list"],
  WorkStore: ["newest", "total"],
  UsageLedger: ["conversation", "hostSpend", "spend"],
  UsageLog: ["opened", "recentRefreshes", "totals"],
  // Kept in files.
  AiKeys: ["hasServerKey", "open", "openFrom", "status"],
  AttachedFiles: ["read"],
  HeldLimit: ["read"],
  Runs: ["active", "get", "history", "logs", "peek"],
  Store: ["get", "list"],
  // Answered by another service.
  AiCatalog: ["find", "known"],
  CheckJob: ["latest"],
  Connections: ["list", "read"],
  Conversations: ["seesImages"],
  DagsterReads: ["assets", "jobs"],
  HistoryTrims: ["finishedTrimApplies", "latestTrim", "trimRevisions"],
  Invites: ["signedIn"],
  LoadHistories: ["get", "read"],
  LoadRunner: ["list", "locations"],
  Lookups: ["read"],
  McpServers: ["icon", "provider", "secret", "status", "tools"],
  PipeChecks: ["latest"],
  RoutineRunner: ["hasConversation", "off", "turnEnds"],
  WebReader: ["read"],
  // Functions of the process itself.
  CallContext: ["now"],
  Context: [
    ...["bundleCustomApp", "capture", "chartResult", "checkCode", "drawCheck"],
    ...["onCodeAsks", "onScriptCall"],
  ],
  OpenStores: ["close", "settled"],
};

/** Each member that only reads, such as PinStore.list. */
export const READS: ReadonlySet<string> = new Set(
  Object.entries(BY_OWNER).flatMap(([owner, names]) => names.map((name) => `${owner}.${name}`)),
);
