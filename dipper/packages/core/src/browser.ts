// What browser code may import from core: schemas, types, and pure functions that never reach
// Node's built-in modules. Everything in @dipper/contracts comes with it, so a new contract needs
// no line here. dependency-cruiser.config.js enforces the Node-free boundary.
export {
  InboxAnswer,
  InboxRequest,
  Proposal as InboxProposal,
  proposedActions,
} from "./inbox/content.ts";
export { InboxList, InboxItem, InboxRow, InboxMessage, InboxMark } from "./inbox/schema.ts";
export * from "@dipper/contracts";
export {
  HomeDesktop,
  HomeWidget,
  HomeEdit,
  type HomeTile,
  type HomeWindow,
  type HomeAddition,
  type HomeLayout,
  type HomeComponent,
  type HomeShortcut,
  type HomeFolder,
  type HomeBinding,
  DESK_COLUMNS,
  DESK_ROWS,
} from "./home/layout.ts";
export {
  TEMPLATE_TEAMS,
  TemplatePreview,
  TemplateSummary,
  type TemplateTeam,
} from "./templates/schema.ts";
export { HomeAttention } from "./home/updates.ts";
export { homeTileAt, homeSizes, foldDesk } from "./home/grid.ts";
export { arrange } from "./home/arrange.ts";
export { initialLayout } from "./home/starter.ts";
export { DynamicSummaryResult } from "./apps/summary-result.ts";
export {
  AiKeySaved,
  AiModelList,
  AiModelTested,
  AiSettings,
  ChatOffReason,
  TYPESAFE_ORIGIN,
  type AiChosenModel,
  type AiKeyStatus,
  type AiModel,
  type AiModelDetails,
  type AiModelsInput,
  type AiProvider,
  type AiProviderInput,
  type AiRole,
} from "./ai/schemas.ts";
export { AiApi, TYPESAFE } from "./ai-presets.ts";
export { CommandEnvelope } from "./command-envelope.ts";
export { RemoteCommand, RemoteCommands, RemoteGroups } from "./hosts/catalog.ts";
export { AiKeyOwners, McpSecretOwners } from "./hosts/secrets.ts";
export { fits, type Static, type TSchema } from "./schema/fits.ts";
export { DeviceCode, DeviceError, DeviceToken, Whose } from "./hosts/device.ts";
export { isRoutineKey } from "./access/person.ts";
export { Audience, audienceText } from "./library/share-schema.ts";
export { searchDocs } from "./guide/search.ts";
export { parsedJson } from "./json.ts";
export {
  AccessEdited,
  AccessList,
  AccessResult,
  AuthRedirect,
  DeviceAuthorization,
  Fluency,
  McpClient,
  Session,
  GroupInfo,
  GroupMembers,
  PersonInfo,
  ScopeMembers,
} from "./access/result.ts";
export { deviceScope, readDeviceScope, type DeviceRequest } from "./access/device-request.ts";
export { ANSWER, type AnswerParts } from "./apps/answer.ts";
export { FILE_ROWS, RENDER_LIMIT_MS } from "./apps/render-limits.ts";
export { csvSheet, type CsvSheet } from "./apps/workbook/csv-sheet.ts";
export { previewStructure } from "./apps/workbook/line-preview.ts";
export { capabilitiesOf } from "./apps/capabilities.ts";
export { cardReads } from "./apps/components/reads.ts";
export { ComponentBundleResult } from "./apps/components/schema.ts";
export { CustomBundleResult, CustomPackageView } from "./apps/custom/schema.ts";
export {
  MAX_INTERACTION_FIELD,
  MAX_INTERACTION_READS,
  type InteractionRead,
  type InteractionTrace,
} from "./apps/custom/interaction-read.ts";
export {
  resolveDriverTree,
  type DriverDatasetState,
  type ResolvedDriverNode,
} from "./apps/kinds/driver-tree-math.ts";
export {
  applyDriverSplits,
  MAX_SPLIT_DEPTH,
  type DriverNodeOrigin,
  type DriverNodeSplitSpec,
  type DriverNodeSplitState,
} from "./apps/kinds/driver-tree-split.ts";
export { inputLabel } from "./apps/input-label.ts";
export { tabInputs, type Filters } from "./hubs/tab-inputs.ts";
export { matchScore, nameScore } from "./library/name-score.ts";
export {
  chartData,
  colorOf,
  COMPARISON,
  hasTimeAxis,
  measuresOf,
  seriesLegendId,
  seriesName,
  type ChartData,
  type ChartLayer,
  type ChartSeries,
  type SeriesColors,
} from "./apps/charts/series.ts";
export { HIGH, loadedLayers, LOW, withLayers, type LayerRead } from "./apps/charts/layers.ts";
export { stackOf, stackTotals } from "./apps/charts/stack.ts";
export {
  LEVEL_NAMES,
  referenceMarks,
  themeColor,
  type ReferenceMark,
} from "./apps/charts/reference-lines.ts";
export {
  scatterData,
  type ScatterAxis,
  type ScatterData,
  type ScatterSpec,
} from "./apps/charts/scatter.ts";
export {
  NO_OVERLAYS,
  overlaySpecOf,
  scatterOverlays,
  type ScatterOverlays,
  type ScatterOverlaySpec,
} from "./apps/charts/scatter-overlays.ts";
export type { SectionMark } from "./apps/charts/scatter-sections.ts";
export type { XY } from "./apps/charts/trendline.ts";
export {
  driverNodeTitle,
  waterfallSteps,
  type WaterfallStep,
} from "./apps/kinds/driver-tree-waterfall.ts";
export { csvField, csvHeader, csvRows } from "./apps/csv.ts";
export { answerCsv, answerFileName } from "./apps/answer-file.ts";
export { unbucketable } from "./apps/sparkline.ts";
export { standardSections } from "./apps/ops/sections.ts";
export { newBlock, placedBy } from "./apps/ops/placing.ts";
export {
  AddedAnswer,
  DiscardedApp,
  DraftChange,
  DraftView,
  EditedApp,
  Published,
  PublishedVersion,
} from "./apps/drafts/schema.ts";
export { DraftSummary, ListedDraft } from "./drafts/schemas.ts";
export { DbtModelPreview } from "./dbt/previewed.ts";
export {
  KeptModelDraft,
  ModelCleanup,
  ModelName as DbtModelName,
  type DbtColumn,
} from "./dbt/draft.ts";
export { isDbtEditDraft } from "./dbt/edit-draft.ts";
export { HubSummary, HubTab, LiveHub } from "./hubs/schema.ts";
export { summarySources } from "./apps/dynamic-sources.ts";
export { blocksOf, placedComponents, withBlocks } from "./apps/tree.ts";
export { missingSelection, startValue } from "./apps/filter-rule.ts";
export { operatorProtected, savedOperators } from "./apps/filter-sources.ts";
export { parseInput } from "./apps/inputs.ts";
export { inputsFromSearch, inputsToSearch } from "./apps/url.ts";
export { describeDates, inputDates } from "./dates/compare.ts";
export { homePeriod } from "./home/range.ts";
export { PulseMode, PulsePeriod, PulseResult } from "./home/pulse-schema.ts";
export { indexNames, phraseOf, spansIn, type Named, type NameIndex } from "./model/match-names.ts";
export {
  canBeOnHome,
  DEFAULT_HOME_RANGE,
  DEFAULT_METRIC_ICON,
  HomeMetric,
  HomeMetricResult,
  HomeMetrics,
  HomeRange,
  Metric,
  MetricList,
  MetricWording,
} from "./model/metric-result.ts";
export { MetricPreviewResult } from "./model/metric-preview-result.ts";
export { CubePreviewResult } from "./model/cube-preview-result.ts";
export { AudiencePreviewResult } from "./cubes/audience-preview.ts";
export { ReviewPreviewResult } from "./cubes/review-draft.ts";
export { CubeEditPreviewResult } from "./cubes/edit-told.ts";
export { lineDiff, type DiffLine } from "./drafts/line-diff.ts";
export { KeptDimensionDraft } from "./dimensions/draft.ts";
export { CubeDetails } from "./cubes/change-result.ts";
export {
  CubeColumn,
  CubeJoin,
  CubeList,
  CubeOrganization,
  type CubeOrganizationEdit,
  sectionTitles,
  CubeSection,
  CubeSegment,
  DEFAULT_CUBE_ICON,
  ListedCube,
} from "./cubes/listed.ts";
export { Calculation } from "./model/metric-result.ts";
export { DraftPreview, SegmentPreviewResult } from "./model/segment-preview-result.ts";
export { Event, EventType, lastDay } from "./events/event.ts";
export { SkillSummary } from "./skills/summary.ts";
export { CHART_BACKGROUNDS, chartVariables, PALETTES } from "./theme/palette.ts";
export { assignSlots } from "./theme/slots.ts";
export { ThemeResult } from "./theme/result.ts";
export {
  ConnectionInfo,
  FluencyChoice,
  NAME_LIMIT,
  NamedPerson,
  RevokedAccess,
  SessionInfo,
  Whoami,
} from "./access/accounts.ts";
export { NewToken, RevokedToken, TokenDays, TokenInfo } from "./access/tokens.ts";
export {
  BEARER,
  CONNECTION_KEY_HINTS,
  ConnectionChanged,
  ApiAnswer,
  ConnectionKeyForm,
  ConnectionList,
  type ConnectionView,
} from "./connections/schema.ts";
export { changedUses, looserThan, stricterOf, useIn } from "./mcp/policy.ts";
export { KNOWN_MCP_SERVERS, providerApp } from "./mcp/known.ts";
export {
  type KnownMcpServer,
  McpChanged,
  type McpPage,
  type McpProviderApp,
  McpServerList,
  type McpServerView,
  McpSignedIn,
  type McpSignIn,
  type McpChoiceChange,
  McpProvider,
  McpSignInStarted,
  McpToolList,
  type McpToolKind,
  type McpToolView,
  McpUse,
  type McpUses,
} from "./mcp/schema.ts";
export { PinnedApp } from "./home/pins.ts";
export {
  buttonOf,
  HomeSteps,
  NEWS,
  pictureOf,
  type HomeNews,
  type HomeStep,
  type HomeStepButton,
} from "./home/steps.ts";
export { CheckStart, Finding, type CheckReads } from "./routines/checks/schema.ts";
export { checkValues } from "./routines/checks/values.ts";
export {
  callOf,
  hasRunOnce,
  RemovedRoutine,
  RoutineRun,
  RoutineRunStarted,
  RoutineView,
  type TaskCall,
  type RoutineGrant,
  type RoutineTransferInput,
} from "./routines/schema.ts";
export { COMPARISONS, presetName, type Comparison, Preset } from "./routines/checks/preset.ts";
export { cronOf, CRON_DAYS, PlainSchedule } from "./schedule/plain.ts";
export { clockTime } from "./schedule/clock.ts";
export { RecentApp } from "./usage/events.ts";
export { UsageStatus, type UsageLimitsInput } from "./usage/status.ts";
export { ConnectorsVersion, DipperVersion, StackInfo, ToolkitRelease } from "./toolkit/schema.ts";
export { parseReleaseNotes, type ReleaseChange } from "./toolkit/notes.ts";
export { Rated, Rating } from "./feedback/feedback.ts";
export {
  hasCustomTiming,
  presetChanges,
  CalendarApplied,
  CalendarPreview,
  type CalendarRequest,
} from "./loads/calendar.ts";
export {
  isAudit,
  isScheduled,
  LoadList,
  LoadRun,
  LoadStarted,
  startsLoad,
  SwitchedLoad,
  type Load as OneLoad,
  type LoadSchedule,
} from "./loads/runner.ts";
export { FIRST_CADENCE, PipeCheckNow } from "./loads/pipe-checks.ts";
export { HistoryCanceled, HistoryLoad, HistoryStarted, LoadHistory } from "./loads/history.ts";
export { historyGoing, type HistoryDays, type HistorySpan } from "./loads/history.ts";
export {
  firstHistorySpan,
  historyDaysIn,
  historyPlan,
  intersectHistorySpans,
  type HistoryPlan,
} from "./loads/history-plan.ts";
export { type EmptiedTable } from "./loads/emptied.ts";
export { EmptyPreview, EmptyStatus } from "./loads/table-empty.ts";
export { TrimPreview, TrimStatus } from "./loads/history-trim.ts";
export { loadTitle, scheduleTitle } from "./loads/titles.ts";
export { placeOfLoad } from "./loads/listable.ts";
export { OneRun, RunCanceled, RunHistory, RunLog } from "./loads/run-reader.ts";
export { isWork, WorkList, WorkRun, WorkRunSummary } from "./tasks/schema.ts";
export { cadenceAdvice, runsAt } from "./loads/cadence.ts";
export type { CadenceAdvice } from "./loads/cadence.ts";
export { ModelDetail, ModelSql, ModelSummary, type ModelColumn } from "./marts/results.ts";
export { ModelRows } from "./warehouse/mart-rows-result.ts";
export { CleanedTables } from "./sources/tables-result.ts";
export { isBookkeeping, RawTables, type RawTable } from "./sources/raw-result.ts";
export { LONGEST_TEXT } from "./warehouse/sample-rows.ts";
export { KeptPipeDraft } from "./pipes/schema.ts";
export {
  AddedSource,
  displayedHosts,
  KeyChecked,
  KeyForm,
  KeySet,
  KeyStatus,
  SettingsChanged,
  type SourceKey,
  SourceKeyList,
  SourceList,
} from "./sources/schemas.ts";
export { findTopPage, pathOf, topPage, type TopPageId, ViewOpened } from "./web/view.ts";
export {
  isMentionKind,
  MENTION_KINDS,
  MENTION_PAGES,
  MENTION_TAGS,
  mentionName,
  mentionNamed,
  mentionPath,
  type Mention,
  mentionTag,
  type MentionKind,
} from "./chat/mentions.ts";

export { AI_NOTE, FunctionResult, LATER_STEPS } from "./functions/schema.ts";
export { saysQuoted, VALUE_TAG } from "./chat/number-tags.ts";
export { ThinkingLevel } from "./ai/thinking.ts";
export { BarSelection } from "./chat/bar-selection.ts";
export { CustomAppError, MOST_ERROR_CHARACTERS } from "./chat/app-error.ts";
export { DriverNodeSelection } from "./chat/node-selection.ts";
export { PlanStatus, statusFrom, type RunStatus } from "./chat/plan-status.ts";
export {
  type AnsweredSet,
  ApprovalMode,
  Attachment,
  ChatPerson,
  ChatStatus,
  ConversationDetail,
  ConversationSummary,
  Coworker,
  CsvFile,
  CustomAppPreview,
  FileRef,
  FollowedRun,
  HistoryItem,
  ImageRef,
  MAX_FILES,
  MAX_FILE_BYTES,
  MAX_IMAGES,
  MAX_IMAGE_BYTES,
  OpenQuestions,
  PageContext,
  Plan,
  type PlanStep,
  Question,
  McpToolUsed,
  QuestionAnswer,
  SavedQuery,
  Script,
  MemorySaved,
  ToolDisplay,
  strictQuestions,
  QueuedMessage,
  Sharing,
} from "./chat/conversation-schema.ts";
export { ContextRead } from "./notes/context-source.ts";
export {
  changesBetween,
  ContextItem,
  ContextAlways,
  ContextPage,
  ContextDocument,
  ContextChange,
  ContextChanges,
  ContextKind,
} from "./chat/context-documents.ts";
export type { SubjectRef } from "./repo/subject.ts";
export { NoteView } from "./notes/schema.ts";
export { Audience as DocumentAudience } from "./schema/document.ts";
export { matchesAudience } from "./access/audience-match.ts";
export { MemorySnapshot, PreferenceReceipt } from "./memory/store.ts";
export { ConsentState, type Suggestion } from "./discovery/store.ts";
export { ShownAnswer } from "./apps/answer.ts";
export {
  LineageConsumerKind,
  LineageEdge,
  LineageGraph,
  LineageLayer,
  LineageNode,
} from "./lineage/schema.ts";
export {
  LineageBuilds,
  type LoadInWindow,
  type ModelAttempt,
  type ModelBuilds,
  type ProjectRun,
} from "./lineage/build-schema.ts";
export {
  RefreshApplied,
  RefreshChoices,
  type RefreshEffect,
  type RefreshFinding,
  type RefreshLoad,
  RefreshPreview,
  RefreshRule,
  type RefreshStanding,
  RefreshStandings,
} from "./lineage/refresh-schema.ts";
export {
  LINEAGE_LAYER_LABEL,
  LINEAGE_LAYER_ORDER,
  propagateStaleness,
  resolveLineageNodeId,
  traceConnected,
  type LineageTarget,
} from "./lineage/graph.ts";
export { CustomRecord } from "./apps/custom/state-store.ts";
export { CustomActionPreview, CustomActionRunResult } from "./apps/custom/schema.ts";
export { readField } from "./toolkit/setup-guide.ts";
