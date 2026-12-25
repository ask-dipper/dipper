// What browser code may import from core: schemas, types, and pure functions that never reach
// Node's built-in modules. Everything in @dipper/contracts comes with it, so a new contract needs
// no line here. dependency-cruiser.config.js enforces the Node-free boundary.
export {
  InboxAttachment,
  InboxAnswer,
  InboxRequest,
  InboxPeople,
  InboxPermission,
  InboxGrant,
  InboxCall,
  Proposal as InboxProposal,
  proposalText,
} from "./inbox/content.ts";
export { messageParts } from "./inbox/links.ts";
export { HANDLES, mentions, outsideThread } from "./inbox/mentions.ts";
export {
  InboxAdd,
  InboxList,
  InboxItem,
  InboxRow,
  InboxMessage,
  InboxMark,
  InboxSend,
} from "./inbox/schema.ts";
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
export { HomeNews, HomeAttention, HomeGreeting } from "./home/updates.ts";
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
export { Audience, audienceText } from "./library/share-schema.ts";
export { searchDocs } from "./guide/search.ts";
export { parsedJson } from "./json.ts";
export {
  AccessEdited,
  AccessList,
  AccessResult,
  AuthRedirect,
  DeviceAuthorization,
  McpClient,
  Session,
  GroupInfo,
  GroupMembers,
  PersonInfo,
  ScopeMembers,
} from "./access/result.ts";
export { deviceScope, readDeviceScope, type DeviceRequest } from "./access/device-request.ts";
export { AppCheck } from "./apps/check-result.ts";
export { ANSWER, type AnswerParts } from "./apps/answer.ts";
export { RENDER_LIMIT_MS } from "./apps/render-limits.ts";
export { csvSheet, type CsvSheet } from "./apps/workbook/csv-sheet.ts";
export { previewStructure } from "./apps/workbook/line-preview.ts";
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
  scatterOverlays,
  type ScatterOverlays,
  type ScatterOverlaySpec,
} from "./apps/charts/scatter-overlays.ts";
export type { XY } from "./apps/charts/trendline.ts";
export {
  driverNodeTitle,
  waterfallSteps,
  type WaterfallStep,
} from "./apps/kinds/driver-tree-waterfall.ts";
export { csvHeader, csvRows } from "./apps/csv.ts";
export { answerCsv, answerFileName } from "./apps/answer-file.ts";
export {
  isCopyableComponent,
  planComponentCopy,
  type CopyableComponent,
} from "./apps/recipes/copy-component.ts";
export { planInlineMetric } from "./apps/recipes/insert-metric.ts";
export { newBlockId } from "./apps/recipes/names.ts";
export { unbucketable } from "./apps/sparkline.ts";
export { standardSections } from "./apps/ops/sections.ts";
export { placedBy, type Placing } from "./apps/ops/placing.ts";
export {
  AddedAnswer,
  CreatedApp,
  DiscardedApp,
  DraftChange,
  DraftView,
  EditedApp,
  Published,
  PublishedVersion,
} from "./apps/drafts/schema.ts";
export { DraftNamed, DraftSummary, ListedDraft } from "./drafts/schemas.ts";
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
export { freeName } from "./apps/rename-inputs.ts";
export { inputsFromSearch, inputsToSearch } from "./apps/url.ts";
export { inputDates } from "./dates/compare.ts";
export { indexNames, phraseOf, spansIn, type Named, type NameIndex } from "./model/match-names.ts";
export {
  canBeOnHome,
  DEFAULT_METRIC_ICON,
  HOME_METRICS,
  HomeMetric,
  HomeMetricResult,
  HomeMetrics,
  HOME_RANGE_MAX,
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
export { Term } from "./terms/term.ts";
export { skillAnswers, SkillSummary, type SkillAnswer } from "./skills/summary.ts";
export { CHART_BACKGROUNDS, chartVariables, PALETTES } from "./theme/palette.ts";
export { assignSlots } from "./theme/slots.ts";
export { ThemeResult } from "./theme/result.ts";
export {
  ConnectionInfo,
  NAME_LIMIT,
  NamedPerson,
  RevokedAccess,
  SessionInfo,
} from "./access/accounts.ts";
export { NewToken, RevokedToken, TokenDays, TokenInfo } from "./access/tokens.ts";
export { changedUses, looserThan, stricterOf, useIn } from "./mcp/policy.ts";
export {
  type KnownMcpServer,
  McpChanged,
  type McpPage,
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
  HomeOffers,
  homeOffersShown,
  isNewThing,
  type HomeThing,
  type HomeThingId,
  type HomeOffersShown,
} from "./home/offers.ts";
export {
  AlertQuery,
  AlertRun,
  AlertStart,
  AlertView,
  CheckResult,
  checkValues,
  RemovedAlert,
} from "./alerts/schema.ts";
export {
  RemovedRoutine,
  RoutineRunStarted,
  RoutineView,
  type RoutineGrant,
} from "./routines/schema.ts";
export { callOf } from "./tasks/call.ts";
export { COMPARISONS, presetName, presetSql, type Comparison, Preset } from "./alerts/preset.ts";
export { cronOf, CRON_DAYS, PlainSchedule } from "./schedule/plain.ts";
export { clockTime } from "./schedule/clock.ts";
export { loadScheduleInWords } from "./schedule/load-words.ts";
export { RecentApp } from "./usage/events.ts";
export { UsageStatus, type UsageLimitsInput } from "./usage/status.ts";
export { ConnectorsVersion, StackInfo, ToolkitRelease } from "./toolkit/schema.ts";
export { Rated, Rating } from "./feedback/feedback.ts";
export {
  baseWindow,
  hasCustomTiming,
  CalendarApplied,
  CalendarPreview,
  type CalendarRequest,
  type CalendarEdit,
  type CalendarWindow,
  type CalendarTiming,
} from "./loads/calendar.ts";
export {
  canPrecede,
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
export { OneRun, RunCanceled, RunHistory } from "./loads/run-reader.ts";
export { WorkRun } from "./tasks/schema.ts";
export { workflowWords } from "./workflows/words.ts";
export { OrderRow, OrderView } from "./orders/schema.ts";
export { CadenceSet, cadenceAdvice, cadenceInWords } from "./loads/cadence.ts";
export type { CadenceAdvice } from "./loads/cadence.ts";
export { runsAt } from "./loads/schedule-observation.ts";
export { ModelDetail, ModelSql, ModelSummary, type ModelColumn } from "./marts/results.ts";
export { ModelRows } from "./warehouse/mart-rows-result.ts";
export { CleanedTables } from "./sources/tables-result.ts";
export { RawTables, type RawTable } from "./sources/raw-result.ts";
export { LONGEST_TEXT } from "./warehouse/sample-rows.ts";
export { KeptPipeDraft } from "./pipes/schema.ts";
export {
  AddedSchedule,
  displayedHosts,
  KeyForm,
  KeySet,
  KeyStatus,
  type SourceKey,
  SourceKeyList,
} from "./sources/schemas.ts";
export {
  ACCENTS,
  AccentSet,
  findTopPage,
  ModeSet,
  pathOf,
  topPage,
  type TopPageId,
  ViewOpened,
} from "./web/view.ts";
export {
  isMentionKind,
  MENTION_KINDS,
  MENTION_PAGES,
  MENTION_TAGS,
  mentionName,
  mentionNamed,
  mentionPath,
  mentionTag,
  type MentionKind,
} from "./chat/mentions.ts";

export { AI_NOTE, FunctionResult } from "./functions/schema.ts";
export { saysQuoted, VALUE_TAG } from "./chat/number-tags.ts";
export { ThinkingLevel } from "./ai/thinking.ts";
export { BarSelection } from "./chat/bar-selection.ts";
export { DriverNodeSelection } from "./chat/node-selection.ts";
export { PlanStatus, statusFrom, type RunStatus } from "./chat/plan-status.ts";
export {
  type AnsweredSet,
  ApprovalMode,
  Attachment,
  ChatStatus,
  ConversationDetail,
  ConversationSummary,
  CsvFile,
  CustomAppPreview,
  DocumentFocus,
  FileRef,
  FollowedRun,
  HistoryItem,
  ImageRef,
  MAX_FILES,
  MAX_FILE_BYTES,
  MAX_IMAGES,
  MAX_IMAGE_BYTES,
  NewMessage,
  OpenQuestions,
  PageContext,
  Plan,
  type PlanStep,
  Question,
  McpToolUsed,
  QuestionAnswer,
  SavedQuery,
  Script,
  Speed,
  ThinkingOptions,
  ToolDisplay,
  strictQuestions,
} from "./chat/conversation-schema.ts";
export { ShownAnswer } from "./apps/answer.ts";
export {
  LineageConsumerKind,
  LineageEdge,
  LineageGraph,
  LineageLayer,
  LineageNode,
} from "./lineage/schema.ts";
export {
  LINEAGE_LAYER_LABEL,
  LINEAGE_LAYER_ORDER,
  propagateStaleness,
  resolveLineageNodeId,
  traceConnected,
  type LineageTarget,
} from "./lineage/graph.ts";
export { CustomRecord } from "./apps/custom/state-store.ts";
export {
  CustomActionPreview,
  CustomActionRunResult,
  CustomPythonResult,
} from "./apps/custom/schema.ts";
