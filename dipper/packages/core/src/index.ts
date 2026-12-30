export { preparePrivateSqlite } from "./private-files.ts";
export type { QuickRequest, QuickWriter } from "./ai-calls/quick-writer.ts";
export { addressed } from "./inbox/access.ts";
export { exactCall, seen } from "./calls/exact-call.ts";
export { explainChange, worthExplaining, type Asked } from "./ai-calls/explain.ts";
export type { SummaryWriter } from "./apps/summary-writer.ts";
export { version } from "./version.ts";
export { brokeReply, crashSite, markCrash } from "./crash.ts";
export { queryPreview } from "./chat/query-preview.ts";
export { maskContacts } from "./privacy/mask.ts";

export { type Command, type Context } from "./command.ts";
export { failure, mayCall, mayRun, resultOf, type Envelope } from "./calls/command.ts";
export { type McpProfile, type Surface } from "./calls/caller.ts";
export {
  builds,
  parseAccess,
  policyNamesOf,
  WAREHOUSE,
  type Access,
  type Person,
} from "./access/access.ts";
export type { Session } from "./access/result.ts";
export { guidePages, type GuidePage } from "./guide/pages.ts";
export { accessLacks, accessLists, managedBy, readAccessFile, routineName } from "./access/file.ts";
export {
  DEVICE_CLIENT,
  deviceScope,
  readDeviceScope,
  type DeviceRequest,
} from "./access/device-request.ts";
export { signOperatorToken, verifyOperatorToken } from "./access/operator-token.ts";
export { starterMetroJoin } from "./cubes/join.ts";
export { geoCubeText } from "./geo/geo-file.ts";
export { calendarCubeText } from "./cubes/calendar-file.ts";
export { withMemberIds } from "./model/subject-ids.ts";
export { newSubjectId } from "./repo/subject.ts";
export { coverageCubeText } from "./cubes/coverage-file.ts";
export {
  clockOf,
  simClock,
  toolEnv,
  pickerIsOn,
  clientsFolder,
  readConfig,
  readWorkerCount,
  readWorkerEnv,
  aiNetworkOf,
  decisionSettings,
  jevModel,
  pagesUrlOf,
  readTestStack,
  serverAddresses,
  type AuthConfig,
  type Config,
} from "./config.ts";
export { contextFor, type ContextOptions } from "./context.ts";
export { isTimeZone, readClientConfig } from "./client-config/file.ts";
export { pricedByDipper, type AiCatalog, type AiTrial } from "./ai/ai-catalog.ts";
export { aiKeysOf, type AiKeys } from "./ai/keys.ts";
export { aiHostOf, hostLimitUsd } from "./ai/host.ts";
export { heldLimitUsd, mayRaiseWorkspace, needsOwnKey } from "./ai/host-key.ts";
export { guardedFetch } from "./ai/guarded-fetch.ts";
export { AI_PRESETS, RESERVED_PROVIDERS } from "./ai-presets.ts";
export { resolveProviders, type ResolvedProvider } from "./ai/providers.ts";
export {
  CHAT_OFF,
  chatOffReason,
  DEFAULT_FAST_MODEL,
  DEFAULT_PRIMARY_MODEL,
  routingChosen,
  type AiProvidersSettings,
  type ClientModels,
  type ConfiguredModel,
} from "./ai/settings-file.ts";
export type { AiNetwork } from "./config.ts";
export {
  TYPESAFE_ORIGIN,
  type AiKeyStatus,
  type AiModel,
  type ChatOffReason,
} from "./ai/schemas.ts";
export { TYPESAFE, type AiApi } from "./ai-presets.ts";
export { openSchedule, type OpenSchedule } from "./passes/open.ts";
export type { ScheduleServices } from "./passes/setting.ts";
export { chatTasks, wordsOf } from "./chat/allowed.ts";
export { buildsOn } from "./chat/builds-on.ts";
export {
  CommandCall,
  PendingGrant,
  Ran,
  type AllowedWrite,
  type Approvals,
  type ChatWork,
  type Ended,
} from "./chat/approvals.ts";
export { memoryWork } from "./kernel/store.ts";
export { Refused } from "./kernel/types.ts";
export type { PassName } from "./schedule/passes.ts";
export { writeMessage } from "./routines/checks/message.ts";
export { postmarkMail, type Mail } from "./email.ts";
export {
  scheduleInWords,
  formatQuietRoutineDivider,
  formatRoutineDivider,
  formatScheduledTime,
} from "./schedule/words.ts";
export { saveRoutineGrant } from "./routines/lifecycle.ts";
export { SKIPPED_AT } from "./routines/decide.ts";
export { type RoutineStore } from "./routines/store.ts";
export { routineAction } from "./routines/calls.ts";
export { callOf, TaskCall, type StoredRoutine } from "./routines/schema.ts";
export { unflaggedWarning } from "./dbt/unflagged.ts";
export { grantMatches, grantTargetOf, isGrantable } from "./routines/grants.ts";
export type {
  PreviousRoutineRun,
  RoutineHeld,
  RoutineNotStarted,
  RoutineRunner,
  RoutineRunOptions,
  RoutineTaskOutput,
  StartedTurn,
  RoutineTurnResult,
  RoutineWait,
} from "./routines/runner.ts";
export { privateHomeMirror } from "./home/mirror/duckdb.ts";
export type { HomeMirror } from "./home/mirror/store.ts";
export { DRAFT_KINDS } from "./commands/draft.ts";
export { asksFirst } from "./asks.ts";
export { batchRefusal, givesOnlySchedule, mayAutoAllow } from "./auto-allow.ts";
export { typesafeDecider, type Decider, type YesNo } from "./typesafe/client.ts";
export {
  changesShown,
  draftPublishApproval,
  draftsIn,
  removeSummary,
  unreadVersion,
} from "./commands/approvals.ts";
export { CommandError, ifRefused } from "./errors.ts";
export { createGate } from "./gate.ts";
export { markReadWorker, NeedsMain } from "./main-thread.ts";
export { onRepoWrite } from "./repo/writes.ts";
export { newSharedReads } from "./cube/shared-reads.ts";
export { configureCubeGate, cubeShare } from "./cube/turns.ts";
export { sandboxHeaders, sandboxPage } from "./apps/custom/bundle.ts";
export { CustomBundleResult } from "./apps/custom/schema.ts";
export type {
  CustomBundleInput,
  CustomBundleOutput,
  CustomBundler,
} from "./apps/custom/bundler.ts";
export { JoinInput } from "./cubes/join-schema.ts";
export {
  COMMAND_GROUPS,
  commandGroup,
  commandSummary,
  describeForHelp,
  shortInput,
  type HelpTopic,
} from "./commands/catalog.ts";
export { draft2020 } from "./commands/json-schema.ts";
export { replyForModel } from "./reply-for-model.ts";
export type { Capture } from "./apps/render.ts";
export {
  RENDER_COOKIE,
  signRenderToken,
  verifyRenderToken,
  type RenderClaims,
  type RenderScope,
} from "./apps/render-token.ts";
export { findApp } from "./apps/files.ts";
export { editState as workbookEditState } from "./apps/workbook/state.ts";
export {
  commandDefinition,
  commands,
  commandsFor,
  requireTheirs,
  commandsOn,
  downloadDataset,
  downloadWarehouse,
  runCommand,
} from "./registry.ts";
export { compactCommandIndex } from "./commands/catalog.ts";
export { followedNow } from "./followed.ts";
export {
  followedThrough,
  notFoundLine,
  startedRuns,
  type Followed,
  type FollowedEnd,
  type FollowedNow,
  type ReadsCommand,
} from "./loads/following.ts";
export { readServerAddress, writeServerAddress } from "./web/server-address.ts";
export {
  readHosts,
  removeHost,
  saveHost,
  useHost,
  type SavedHost,
  type SavedHosts,
} from "./hosts/credentials.ts";
export { clientSettings, type ClientSettings } from "./config.ts";
export type { Invite, Invites } from "./access/invites.ts";
export type { TokenDays, TokenInfo, TokenStore } from "./access/tokens.ts";
export {
  Whoami,
  type AccountProfile,
  type AccountStore,
  type ConnectionInfo,
  type SignInServices,
  type StoredSession,
} from "./access/accounts.ts";
export type { Fluency } from "./access/result.ts";
export type { Skill } from "./skills/file.ts";
export { savedRoutineSkill, skillsFor } from "./skills/repo.ts";
export { stepsOf } from "./skills/steps.ts";
export { templateSkill } from "./templates/library.ts";
export { skillAnswers } from "./skills/summary.ts";
export { validateRepo } from "./validate-repo.ts";
export type { WebReader } from "./web/reader.ts";
export { feedbackFooter } from "./commands/feedback.ts";
export type { IssueFiler } from "./feedback/issue-filer.ts";
export { hasContactMask } from "./privacy/mask.ts";
export { mcpIconOf } from "./commands/mcp-servers.ts";
export { mcpUseOf } from "./commands/mcp-tools.ts";
export { KNOWN_MCP_SERVERS, withClientOf } from "./mcp/known.ts";
export { readMcpServers, whereOf, type McpServer } from "./mcp/file.ts";
export { mcpServersFor } from "./mcp/users.ts";
export { clientDocument, MCP_CLIENT_PATH } from "./mcp/oauth.ts";
export { openConnections } from "./connections/service.ts";
export {
  APPLY,
  ApplyInput,
  applyWords,
  dataHoursOf,
  limitOf,
  runsAllowed,
} from "./connections/apply.ts";
export { LATER_STEPS, type Proposed } from "./functions/schema.ts";
export { openMcpServers } from "./mcp/open.ts";
export type { McpServers } from "./mcp/service.ts";
export type { McpUse } from "./mcp/schema.ts";
export { proxyWebReader } from "./web/proxy-reader.ts";
export { connectionRefusal } from "./loads/connection-refusal.ts";
export { KeyForm } from "./sources/schemas.ts";
export { ConnectionKeyForm } from "./connections/schema.ts";
export { CubePreviewResult } from "./model/cube-preview-result.ts";
export { DraftPreview } from "./model/segment-preview-result.ts";
export { reviewSince, reviewText } from "./feedback/review.ts";
export type { Stores, OpenStores } from "./store-types.ts";
export { memoryKeychain, type Keychain } from "./keychain/store.ts";
export { memoryAppDrafts } from "./apps/drafts/draft.ts";
export { memoryStores, postgresStores, storeMigration } from "./stores.ts";
export type { LostEvents } from "./usage/store.ts";
export type { UsageEvent, UsageLog } from "./usage/events.ts";
export { Activity, type PendingOrigin, activityOrigin } from "./usage/activity.ts";
export { workUuid, workKey } from "./tasks/activity.ts";
export {
  authorize as authorizeAction,
  authorizeRemoval,
  memoryAudit,
  type AuditLoss,
  type Place as AuditPlace,
  type AuditStore,
  type FinishAudit,
} from "./usage/audit.ts";
export { accessOf, knownScopes, type GrantDetails } from "./access/grants.ts";
export { alwaysContextForModel } from "./registry.ts";
// For other packages' tests: a copy of fixtures/client, a small Cube model, a fake Cube and a start-only
// Dagster on this machine, and a fake code run. These helpers import nothing from the test runner.
export { commitAll, fixtureRepo, logOf } from "./test/client-repo.ts";
export { authorIn, repoWithModel, resetCube, reviewed } from "./test/metric-repo.ts";
export { editedApp } from "./apps/edited-app.ts";
export { startFakeCube } from "./cube/fake.ts";
export { callLine, doneLine, fakeSandbox } from "./sandbox/fake.ts";
export { analysisFixture, chatSandbox, trendSteps, type ScriptStep } from "./functions/fixtures.ts";
export { dagsterAsk } from "./dagster/client.ts";
export { REFRESH, startOnlyDagster } from "./dagster/start-only-fake.ts";
export { escapeAttribute, escapeClosingTag } from "./chat/closing-tag.ts";
export { firstSentence } from "./listed.ts";
export { type AttachedFiles } from "./chat/attached-files.ts";
export { previewCsv } from "./dbt/csv-preview.ts";
export { csvRow } from "./dbt/seed-csv.ts";
export { withoutTags } from "./chat/mentions.ts";
export { Day } from "./dates/calendar.ts";
export {
  alertsCrossed,
  hostKeysUsedUp,
  limitCheck,
  limitMessage,
  type Caps,
  type HostKeyLimits,
  type LimitReached,
  type UsageAlert,
} from "./usage/caps.ts";
export { monthIn, type LedgerRun, type LedgerTotals, type UsageLedger } from "./usage/ledger.ts";
export { fluencyOf } from "./access/fluency.ts";
export { rememberedOf, type Remembered } from "./memory/remembered.ts";
export { guidanceFor, type Guidance } from "./commands/skill-guidance.ts";
export { MemoryLearned } from "./commands/memory.ts";
export { inTurn } from "./in-turn.ts";
export { isRoutineKey, personKey } from "./access/person.ts";
export { sharedChatProblem } from "./surface.ts";
export { memoryLedger } from "./usage/memory.ts";
export { pathOf, ViewOpened } from "./web/view.ts";
export { contrastRatio } from "./theme/color.ts";
export { askDipper, type CallCommand, type ChatReply } from "./chat/ask.ts";
export type { Attachment, CsvFile } from "./chat/conversation-schema.ts";
export type { ErrorCode } from "./errors.ts";
export type {
  AnswerOutcome,
  BeforeAccess,
  BeforeDecision,
  Conversations,
  NewConversation,
  StoredImage,
  SubmissionLink,
  TurnState,
  WithdrawOutcome,
} from "./chat/conversations.ts";
export { chatFileIn } from "./chat/conversations.ts";

export { AI_NOTE, FunctionResult, type StartedFunction } from "./functions/schema.ts";
export { CodeResult, ScriptCall, type RunAsk } from "./sandbox/protocol.ts";
export type { ChatStep } from "./chat-steps.ts";
export { Screenshot } from "@dipper/contracts";
export { draftPictures } from "./commands/screenshot.ts";
export { writesCustomDraft } from "./chat/draft-picture.ts";
export {
  APP_PACKAGES,
  importProblem,
  packageOf,
  suppliedBy,
  type CodeKind,
} from "@dipper/contracts";
export { Answer, type ChartResult } from "./apps/answer.ts";
export { KIND_HINTS } from "@dipper/contracts";
export { canonical, fieldsOf, isRecord, parsedJson } from "./json.ts";
export { counted, listed } from "./listed.ts";
export { nameInWords } from "@dipper/contracts";
export { CubeQuery, QueryResult } from "./cube/schema.ts";
export { QueryRunInput } from "./query/input.ts";
export { pastLimitMs } from "./past-limit.ts";
export { duration } from "./duration.ts";
export { says, saysQuoted, VALUE_TAG, type QuotedNumber } from "./chat/number-tags.ts";
export { DEFAULT_THINKING_LEVEL, THINKING_LEVELS, ThinkingLevel } from "./ai/thinking.ts";
export { parseYaml } from "./parse.ts";
export { importsOf } from "./apps/custom/source.ts";
export type { CodeChecker } from "./apps/components/checks.ts";
export { ComponentBundleResult } from "./apps/components/schema.ts";
