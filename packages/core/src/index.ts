export { preparePrivateSqlite } from "./private-files.ts";
export {
  Suggestion,
  Suggestions,
  SuggestionKey,
  SuggestionId,
  type Approval as NoteApproval,
} from "./notes/suggestion-schema.ts";
export type { OverviewWriter } from "./notes/writer.ts";
export type { SummaryWriter } from "./apps/summary-writer.ts";
export { Sources, Source, Lookup as NoteLookup } from "./notes/evidence-schema.ts";
export { version } from "./version.ts";
export { maskContacts } from "./privacy/mask.ts";

export {
  failure,
  mayRun,
  type Command,
  type Context,
  type Envelope,
  type McpProfile,
  type Surface,
} from "./command.ts";
export {
  listPeople,
  parseAccess,
  policyNamesOf,
  type Access,
  type Person,
  type Role,
} from "./access/access.ts";
export type { Session } from "./access/result.ts";
export { agentGuidesFor } from "./guide/agent.ts";
export { builds, guidePages, type GuidePage } from "./guide/pages.ts";
export { readAccessFile } from "./access/file.ts";
export { calendarCubeText } from "./cubes/calendar-file.ts";
export { coverageCubeText } from "./cubes/coverage-file.ts";
export {
  toolEnv,
  pickerIsOn,
  readConfig,
  decisionSettings,
  readTestStack,
  serverAddresses,
  type AuthConfig,
  type Config,
} from "./config.ts";
export {
  DEFAULT_PRIMARY_MODEL,
  contextFor,
  isTimeZone,
  pagesUrlOf,
  readClientConfig,
} from "./context.ts";
export { ownerContext } from "./schedule/owner.ts";
export { historyTrimBuildPass } from "./history-trim-builds.ts";
export {
  scheduleInWords,
  formatQuietRoutineDivider,
  formatRoutineDivider,
  formatScheduledTime,
} from "./schedule/words.ts";
export { recordRoutineOutcome } from "./routines/validate.ts";
export { runDueRoutines } from "./routines/scheduler.ts";
export { memoryRoutines, type RoutineStore } from "./routines/store.ts";
export type { Routine, RoutineGrant } from "./routines/schema.ts";
export {
  addRoutineGrant,
  grantMatches,
  grantTargetOf,
  isGrantable,
  type RoutineGrantTarget,
} from "./routines/grants.ts";
export type {
  PreviousRoutineRun,
  RoutineNotStarted,
  RoutineRunner,
  RoutineRunOptions,
  RoutineStart,
  RoutineTurnResult,
  RoutineWait,
} from "./routines/runner.ts";
export { duckdbMirror, privateHomeMirror } from "./usage/home-mirror.ts";
export { refreshHomeMirror, refreshIsDue } from "./home/mirror/refresh.ts";
export type { HomeMirror } from "./home/mirror/store.ts";
export { runDueSummaries } from "./apps/summary-pass.ts";
export { runDueAlerts, type AlertMessage } from "./alerts/scheduler.ts";
export { writeMessage } from "./alerts/message.ts";
export { DRAFT_KINDS, KINDS } from "./commands/draft.ts";
export { asksFirst } from "./asks.ts";
export { AUTO_ALLOW_POLICY, batchRefusal, changesWhoSees, mayAutoAllow } from "./auto-allow.ts";
export {
  typesafeDecider,
  type Decided,
  type Decider,
  type DecisionSettings,
  type YesNo,
} from "./typesafe/client.ts";
export {
  draftPublishApproval,
  draftsIn,
  removeSummary,
  unreadDiscard,
  unreadPublish,
  unreadVersion,
} from "./commands/approvals.ts";
export { CommandError } from "./errors.ts";
export { sandboxFrameCsp } from "./apps/custom/bundle.ts";
export { CustomBundleResult } from "./apps/custom/schema.ts";
export type {
  CustomBundleInput,
  CustomBundleOutput,
  CustomBundler,
} from "./apps/custom/bundler.ts";
export { JoinInput } from "./commands/cube-joins.ts";
export {
  COMMAND_GROUPS,
  commandGroup,
  commandSummary,
  describeCommand,
  shortInput,
  type CliTaskId,
} from "./commands/catalog.ts";
export { draft2020 } from "./commands/json-schema.ts";
export { capturePage, type Capture } from "./apps/render.ts";
export {
  RENDER_COOKIE,
  RENDER_TOKEN_LIFETIME_S,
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
  commandsOn,
  downloadDataset,
  listCommands,
  listGroups,
  runCommand,
} from "./registry.ts";
export {
  followedNow,
  notFoundLine,
  startedRuns,
  type Followed,
  type FollowedEnd,
  type FollowedNow,
} from "./loads/followed.ts";
export type { Invite, Invites } from "./access/invites.ts";
export type { TokenDays, TokenInfo, TokenStore } from "./access/tokens.ts";
export type { Skill } from "./skills/file.ts";
export { savedRoutineSkill, skillsFor } from "./skills/repo.ts";
export { skillAnswers } from "./skills/summary.ts";
export { validateRepo } from "./validate-repo.ts";
export type { WebReader } from "./web/reader.ts";
export type { IssueFiler } from "./feedback/issue-filer.ts";
export { proxyWebReader } from "./web/proxy-reader.ts";
export type { Sandbox } from "./sandbox/sandbox.ts";
export { cadenceInWords } from "./loads/cadence.ts";
export { KeyForm, type KeyField, type KeyStatus } from "./sources/schemas.ts";
export type { SourceSetup } from "./sources/library.ts";
export { MetricPreviewResult } from "./metrics/preview-result.ts";
export { CubePreviewResult } from "./cubes/preview-result.ts";
export { DraftPreview } from "./metrics/segment-preview-result.ts";
export { reviewSince, reviewText } from "./feedback/review.ts";
export type { Stores, OpenStores } from "./store-types.ts";
export { memoryStores, postgresStores } from "./stores.ts";
export { readBrandContext, readBrandContextForModel } from "./repo/brand-context.ts";
// For other packages' tests: a copy of fixtures/client, a fake Cube on this machine, and a fake
// code run. These helpers import nothing from the test runner.
export { fixtureRepo } from "./commands/client-repo.ts";
export { startFakeCube } from "./cube/fake.ts";
export { callLine, doneLine, fakeSandbox } from "./sandbox/fake.ts";
export { escapeAttribute, escapeClosingTag } from "./chat/closing-tag.ts";
export { appEditHelp, type AppEditHelpQuery } from "./commands/app-edit-help.ts";
export { firstSentence } from "./commands/describe-input.ts";
export { folderFiles, type AttachedFiles } from "./chat/attached-files.ts";
export { csvRow, parseCsv, SEED_FILE_CAP } from "./dbt/seed-csv.ts";
export {
  MENTION_PAGES,
  MENTION_TAGS,
  mentionsIn,
  withoutTags,
  type Mention,
  type MentionKind,
} from "./chat/mentions.ts";
export { Day, todayIn } from "./dates/calendar.ts";
export type { Caps } from "./command.ts";
export { alertsCrossed, ceilingCheck, ceilingMessage, type CapAlert } from "./usage/caps.ts";
export {
  monthIn,
  monthSpend,
  personKey,
  type LedgerRun,
  type LedgerTotals,
  type UsageLedger,
} from "./usage/ledger.ts";
export { memoryLedger } from "./usage/memory.ts";
export { ACCENTS, AccentSet, ModeSet, pathOf, ViewOpened, ViewSet } from "./web/view.ts";
export { contrastRatio } from "./theme/color.ts";
export { Rating, memoryFeedback, type FeedbackStore } from "./feedback/feedback.ts";

export { AnalysisResult } from "./stats/schema.ts";
export { CodeResult, type RunAsk } from "./sandbox/protocol.ts";
export { Screenshot } from "@dipper/contracts";
export { ANSWER, Answer, type ChartResult } from "./apps/answer.ts";
export { KIND_HINTS } from "@dipper/contracts";
export { PLAIN_WORDS, plainWordLines } from "./chat/plain-words.ts";
export { DEFAULT_HOME_DAYS } from "./home/range.ts";
export { canonical } from "./canonical.ts";
export { listed } from "./listed.ts";
export { CubeQuery, QueryInput, QueryResult } from "./cube/schema.ts";
export { says, saysQuoted, VALUE_TAG, type QuotedNumber } from "./chat/number-tags.ts";
export { DEFAULT_THINKING_LEVEL, THINKING_LEVELS, ThinkingLevel } from "./chat/thinking.ts";
export { COLORS, ICONS } from "@dipper/contracts";
export { parseYaml } from "./parse.ts";
export { WorkingKey, WorkingNote } from "./notes/working-schema.ts";
export { clearConversation } from "./notes/lifecycle.ts";
export { sweepWorking } from "./notes/working-store.ts";
