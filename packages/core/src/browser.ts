// What browser code may import from core: schemas, types, and pure functions that never reach
// Node's built-in modules. The app contracts live in @dipper/contracts, and this entry point
// keeps the same browser API. dependency-cruiser.config.js enforces the Node-free boundary.
export { DynamicSummaryResult } from "./apps/summary-result.ts";
export {
  AiApi,
  AiKeySaved,
  AiModelList,
  AiModelTested,
  AiSettings,
  TYPESAFE,
  type AiChosenModel,
  type AiKeyStatus,
  type AiModel,
  type AiModelDetails,
  type AiModelsInput,
  type AiProvider,
  type AiProviderInput,
  type AiRole,
} from "./ai/schemas.ts";
export { CommandEnvelope } from "./command-envelope.ts";
export { Audience, audienceText } from "./library/share-schema.ts";
export { searchDocs } from "./guide/search.ts";
export type { ErrorCode } from "./errors.ts";
export {
  AccessEdited,
  AccessList,
  AccessResult,
  AuthRedirect,
  McpClient,
  Session,
  GroupInfo,
  GroupMembers,
  PersonInfo,
  ScopeMembers,
} from "./access/result.ts";
export { AppCheck } from "./apps/check-result.ts";
export {
  ANSWER,
  Answer,
  CHART_CELL_LIMIT,
  CHART_SERIES_LIMIT,
  type AnswerParts,
} from "./apps/answer.ts";
export { boundOf, formatsOf, MAX_DOCUMENT_BLOCKS } from "@dipper/contracts";
export { previewStructure } from "./apps/workbook/line-preview.ts";
export { cardReads } from "./apps/components/reads.ts";
export { ComponentBundleResult } from "./apps/components/schema.ts";
export { CustomBundleResult, CustomCheckResult, CustomPackageView } from "./apps/custom/schema.ts";
export {
  MAX_INTERACTION_FIELD,
  MAX_INTERACTION_READS,
  type InteractionRead,
  type InteractionTrace,
} from "./apps/custom/interaction-read.ts";
export {
  AppDocument,
  CapabilityListDiff,
  CustomApp,
  CustomCheckItem,
  CustomReview,
  CustomTableSchema,
  DocumentBlock,
  formatMetricToken,
  inlineMetricDatasets,
  parseMetricToken,
  rewriteDerivedSql,
  splitInlineMetricParts,
  type DocumentHeadingLevel,
  type InlineMetricRef,
} from "@dipper/contracts";
export {
  Workbook,
  WarehousePreview,
  WarehouseRefresh,
  WarehouseSource,
  WorkbookCell,
  type OutputInfo,
  type NamedRange,
  rectangle,
  definedReference,
  WorkbookOp,
  WorkbookOps,
  WorkbookCreated,
  WorkbookSaved,
  WorkbookSelection,
  addressOf,
  SheetName,
  SHEET_COLUMNS,
  SHEET_ROWS,
  MAX_SHEETS,
  MAX_WORKBOOK_CELLS,
  MAX_WORKBOOK_BYTES,
  type WorkbookSheet,
} from "@dipper/contracts";
export { kpi } from "@dipper/contracts";
export {
  allDriverExpandableIds,
  defaultDriverExpandedIds,
  driverNodeId,
  type ComponentOption,
  ComponentOptions,
  custom,
  type CustomComponent,
  optionProblem,
  type OptionValue,
  optionValues,
  driverTree,
  driverTreeDatasets,
  type DriverImpactUnits,
  type DriverTreeComponent,
} from "@dipper/contracts";
export {
  reconcilingLeafImpacts,
  resolveDriverTree,
  type DriverDatasetState,
  type ResolvedDriverNode,
} from "./apps/kinds/driver-tree-math.ts";
export {
  applyDriverSplits,
  type DriverNodeOrigin,
  type DriverNodeSplitSpec,
  type DriverNodeSplitState,
} from "./apps/kinds/driver-tree-split.ts";
export { placeholder } from "@dipper/contracts";
export { dynamicSummary, type DynamicSummary } from "@dipper/contracts";
export { markdown } from "@dipper/contracts";
export { combo, type ComboComponent } from "@dipper/contracts";
export {
  mapChart,
  prepareMap,
  type MapComponent,
  type Market,
  type MetroMap,
} from "@dipper/contracts";
export { sankey, prepareSankey, type SankeyComponent, type SankeyLink } from "@dipper/contracts";
export { scatter, type ScatterComponent, type AxisScale } from "@dipper/contracts";
export { series, type SeriesComponent, type SeriesType } from "@dipper/contracts";
export { percentStackProblem, stackProblem } from "@dipper/contracts";
export type { AxisEnds, YAxis } from "@dipper/contracts";
export { highlightOf, type Highlight, type HighlightColor } from "@dipper/contracts";
export { COLUMN_WIDTH } from "@dipper/contracts";
export {
  levelOf,
  MOST_REFERENCE_LINES,
  type AxisReferenceLine,
  type ReferenceLine,
  type ReferenceLines,
  type ScatterReferenceLines,
} from "@dipper/contracts";
export { DEFAULT_WINDOW, type Trendline, type TrendlineKind } from "@dipper/contracts";
export {
  LONGEST_TITLE,
  matchesColumn,
  SERIES_SLOTS,
  THEME_COLORS,
  type Stroke,
  type ThemeColor,
} from "@dipper/contracts";
export { withLabels } from "@dipper/contracts";
export { table } from "@dipper/contracts";
export { totalCells, totalHint, totalParts, totalsLabel, type Totals } from "@dipper/contracts";
export { csvHeader, csvRows } from "./apps/csv.ts";
export {
  DatasetResult,
  DatasetSlice,
  ExportedFile,
  OptionsResult,
  SplitDimension,
  SplitDimensionsResult,
} from "@dipper/contracts";
export {
  App,
  type Callout,
  AppCan,
  AppSummary,
  AppSettingsResult,
  ArchivedApp,
  LiveApp,
  OpenedApp,
  Component,
  type DataComponent,
  type Input,
  parseRef,
} from "@dipper/contracts";
export { COLORS, ICONS, lookOf, type Color, type Icon, type Look } from "@dipper/contracts";
export { FilterPicker, FilterChoice, AppOp, MAX_APP_EDIT_OPS } from "@dipper/contracts";
export { unbucketable } from "./apps/sparkline.ts";
export { standardSections } from "./apps/ops/sections.ts";
export { placedBy, type Placing } from "./apps/ops/placing.ts";
export {
  COLUMNS,
  dropRow,
  GAP_PX,
  landing,
  MAX_HEIGHT,
  place,
  ROW_PX,
  snapHeight,
  stepHeight,
  type Block,
} from "@dipper/contracts";
export { smallestSize, type Size } from "@dipper/contracts";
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
export { ALL, HubSummary, HubTab, LiveHub, type HubFilter } from "./hubs/schema.ts";
export { filterLeaves } from "@dipper/contracts";
export {
  acceptsSegments,
  datasetGrouping,
  datasetInputs,
  datasetsRead,
  inputsRead,
  isDerived,
  segmentOptions,
  readsDataset,
} from "@dipper/contracts";
export {
  comparedValue,
  compareDataset,
  compareSource,
  sparklineSource,
  type SparklineSource,
} from "@dipper/contracts";
export { summarySources } from "./apps/dynamic-sources.ts";
export { blocksOf, placedComponents, withBlocks } from "./apps/tree.ts";
export { missingSelection, startValue } from "./apps/filter-rule.ts";
export { operatorProtected, savedOperators } from "./apps/filter-sources.ts";
export { parseInput } from "./apps/inputs.ts";
export { inputsFromSearch, inputsToSearch } from "./apps/url.ts";
export {
  type Column,
  DOWNLOAD_TIME_LIMIT_MS,
  type Filter,
  QueryInput,
  QueryResult,
  ROW_LIMIT,
} from "./cube/schema.ts";
export {
  addDays,
  CalendarResult,
  daysBetween,
  formatterIn,
  startOf,
  todayIn,
  Unit,
  Weekday,
} from "./dates/calendar.ts";
export { inputDates } from "./dates/compare.ts";
export { clockIn, minutesOf } from "./dates/grain.ts";
export { type Compare, DateRangeValue } from "./dates/expression.ts";
export { periodOf } from "@dipper/contracts";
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
} from "./metrics/result.ts";
export { MetricPreviewResult } from "./metrics/preview-result.ts";
export { CubePreviewResult } from "./cubes/preview-result.ts";
export { AudiencePreviewResult } from "./cubes/audience-preview.ts";
export { CubeEditPreviewResult } from "./cubes/edit-told.ts";
export { KeptDimensionDraft } from "./dimensions/draft.ts";
export { CubeDetails } from "./cubes/change-result.ts";
export {
  Calculation,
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
export { listed } from "./listed.ts";
export { DraftPreview, SegmentPreviewResult } from "./metrics/segment-preview-result.ts";
export { Event, EventType, lastDay } from "./events/event.ts";
export { Term } from "./terms/term.ts";
export { skillAnswers, SkillSummary, type SkillAnswer } from "./skills/summary.ts";
export { CHART_BACKGROUNDS, chartVariables, PALETTES } from "./theme/palette.ts";
export { assignSlots } from "./theme/slots.ts";
export { ThemeResult } from "./theme/result.ts";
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
  McpServerId,
  McpSignInStarted,
  McpToolName,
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
export { COMPARISONS, presetSql, type Comparison } from "./alerts/preset.ts";
export { clockTime } from "./schedule/clock.ts";
export { loadScheduleInWords } from "./schedule/load-words.ts";
export { RecentApp } from "./usage/events.ts";
export { UsageStatus, type UsageLimitsInput } from "./usage/status.ts";
export { PipelinesVersion, StackInfo, ToolkitRelease } from "./toolkit/schema.ts";
export { Rated, Rating } from "./feedback/feedback.ts";
export { Freshness } from "./sources/freshness.ts";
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
  isScheduled,
  LoadList,
  LoadRun,
  LoadStarted,
  SwitchedLoad,
} from "./loads/runner.ts";
export { FIRST_CADENCE, PipeCheckNow } from "./pipes/checks.ts";
export { HistoryCanceled, HistoryLoad, HistoryStarted, LoadHistory } from "./loads/history.ts";
export { historyGoing, type HistoryDays, type HistorySpan } from "./loads/history.ts";
export {
  firstHistorySpan,
  historyDaysIn,
  historyPlan,
  intersectHistorySpans,
  type HistoryPlan,
} from "./loads/history-plan.ts";
export { TrimPreview, TrimStatus } from "./loads/history-trim.ts";
export { loadTitle, scheduleTitle } from "./loads/titles.ts";
export { placeOfLoad } from "./loads/listable.ts";
export { OneRun, RunCanceled, RunHistory } from "./loads/run-reader.ts";
export { CadenceSet, cadenceAdvice, cadenceInWords } from "./loads/cadence.ts";
export type { CadenceAdvice } from "./loads/cadence.ts";
export { runsAt } from "./sources/schedule-observation.ts";
export {
  ModelDetail,
  ModelRows,
  ModelSql,
  ModelSummary,
  type ModelColumn,
} from "./marts/results.ts";
export { CleanedTables } from "./sources/tables-result.ts";
export { RawTables, type RawTable } from "./sources/raw-result.ts";
export { LONGEST_TEXT } from "./warehouse/sample-rows.ts";
export { KeptPipeDraft } from "./pipes/schema.ts";
export {
  AddedSchedule,
  KeyForm,
  KeySet,
  KeyStatus,
  publicHostField,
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

export { AnalysisResult } from "./stats/schema.ts";
export { CodeResult } from "./sandbox/protocol.ts";
export {
  decimalsOf,
  columnLabel,
  formatCell,
  formatDateTime,
  formatDay,
  formatSingle,
  formatNumber,
  formatTick,
  MOST_DECIMALS,
  NumberFormat,
  numberFormatOf,
  numberFormatter,
  styleOf,
  type Formats,
} from "@dipper/contracts";
export { saysQuoted, VALUE_TAG } from "./chat/number-tags.ts";
export { ThinkingLevel } from "./chat/thinking.ts";
export { parseCsv, SEED_FILE_CAP } from "./dbt/seed-csv.ts";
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
