// Browser-safe contracts shared by the core runtime and the web client.
export {
  MOST_DECIMALS,
  NumberFormat,
  decimalsOf,
  columnLabel,
  nameInWords,
  formatCell,
  formatDateTime,
  formatDay,
  formatNumber,
  formatSingle,
  singleFormat,
  formatTick,
  numberFormatOf,
  numberFormatter,
  styleOf,
} from "./apps/format.ts";
export { Change, changeOf, columnAsSet } from "./apps/change.ts";
export type { FormatCell, Formats } from "./apps/format.ts";
export {
  boundsOf,
  compares,
  comparesItself,
  derivedProblems,
  functionParams,
  holdsValues,
  isUngoverned,
  unexplained,
  prepareSql,
  readsDateRange,
  rewriteDerivedSql,
  sqlParameters,
  upstreamsOf,
  upstreamTables,
} from "./apps/derived.ts";
export { filterLeaves, mapFilterLeaves } from "./apps/filters.ts";
export {
  datasetGrouping,
  datasetInputs,
  acceptsSegments,
  datasetMembers,
  datasetsRead,
  groupedOf,
  inputsRead,
  membersRead,
  readsDataset,
} from "./apps/reads.ts";
export {
  CUSTOM_CALCULATION,
  CustomCalculation,
  marksOf,
  Ungoverned,
  DatasetResult,
  DatasetSlice,
  Dates,
  ExportedFile,
  OptionsResult,
  Screenshot,
  SplitDimension,
  SplitDimensionsResult,
} from "./apps/result.ts";
export { COLUMN_WIDTH, headingRoom, valueRoom } from "./apps/kinds/cells.ts";
export { combo } from "./apps/kinds/combo.ts";
export type { ComboComponent } from "./apps/kinds/combo.ts";
export {
  MAX_TREE_DEPTH,
  MAX_TREE_NODES,
  allDriverExpandableIds,
  defaultDriverExpandedIds,
  driverNodeId,
  driverTree,
  driverTreeDatasets,
  driverTreeDepth,
  walkDriverNodes,
} from "./apps/kinds/driver-tree.ts";
export type {
  DriverDirection,
  DriverImpactUnits,
  DriverNode,
  DriverTreeComponent,
  WalkedDriverNode,
} from "./apps/kinds/driver-tree.ts";
export { dynamicSummary, type DynamicSummary } from "./apps/kinds/dynamic-summary.ts";
export { highlightOf } from "./apps/kinds/highlight.ts";
export type { HighlightColor } from "./apps/kinds/highlight.ts";
export {
  AnswerComponent,
  Component,
  KINDS,
  KIND_HINTS,
  boundOf,
  formatsOf,
} from "./apps/kinds/index.ts";
export {
  TRENDED_KPI,
  compareDataset,
  compareSource,
  comparedValue,
  kpi,
  sparklineSource,
} from "./apps/kinds/kpi.ts";
export type { KpiCompare, SparklineSource } from "./apps/kinds/kpi.ts";
export { withLabels } from "./apps/kinds/labels.ts";
export { markdown } from "./apps/kinds/markdown.ts";
export {
  Field,
  LONGEST_TITLE,
  NAME,
  NAME_LENGTH,
  SERIES_SLOTS,
  THEME_COLORS,
  Title,
  matchesColumn,
  namedColumn,
} from "./apps/kinds/parts.ts";
export type { Bound, Stroke, ThemeColor } from "./apps/kinds/parts.ts";
export { levelCells, settledLevels } from "./apps/levels.ts";
export { namedReads, renameNamedReads, type NamedRead } from "./apps/named-reads.ts";
export type { Layer } from "./apps/kinds/layers.ts";
export type { LevelRows, Settled } from "./apps/levels.ts";
export type { CellsAt } from "./apps/kinds/cells.ts";
export type { RuleAt } from "./apps/kinds/highlight.ts";
export type { Level, NumberFrom } from "./apps/kinds/number-from.ts";
export type { LineAt } from "./apps/kinds/reference-lines.ts";
export type { AxisAt } from "./apps/kinds/y-axis.ts";
export { MOST_REFERENCE_LINES, levelOf } from "./apps/kinds/reference-lines.ts";
export type { ReferenceLine } from "./apps/kinds/reference-lines.ts";
export { hasSection, sectionPlace } from "./apps/kinds/sections.ts";
export type { Section } from "./apps/kinds/sections.ts";
export {
  sankey,
  prepareSankey,
  type SankeyComponent,
  type SankeyLink,
} from "./apps/kinds/sankey.ts";
export {
  GEOGRAPHIES,
  mapChart,
  prepareMap,
  type MapComponent,
  type Market,
  type MetroMap,
} from "./apps/kinds/map.ts";
export { scatter } from "./apps/kinds/scatter.ts";
export type { AxisScale, ScatterComponent } from "./apps/kinds/scatter.ts";
export { section } from "./apps/kinds/section.ts";
export { series } from "./apps/kinds/series.ts";
export type { SeriesComponent, SeriesType } from "./apps/kinds/series.ts";
export { hasSeriesSplit, percentStackProblem, stackProblem } from "./apps/kinds/stack.ts";
export { table } from "./apps/kinds/table.ts";
export {
  Totals,
  needsCubeTotals,
  totalCells,
  totalHint,
  totalParts,
  totalText,
  totalsLabel,
} from "./apps/kinds/totals.ts";
export { DEFAULT_WINDOW, Trendline } from "./apps/kinds/trendline.ts";
export type { TrendlineKind } from "./apps/kinds/trendline.ts";
export { AxisEnds, YAxis, scaleProblems } from "./apps/kinds/y-axis.ts";
export { Instructions, MAX_INSTRUCTIONS } from "./apps/instructions.ts";
export { COLORS, Color, ICONS, Icon, folderOf, lookOf } from "./apps/look.ts";
export type { Look } from "./apps/look.ts";
export { FilterPicker } from "./apps/filter-picker.ts";
export {
  AppEditOp,
  type FreezeSlides,
  AppOp,
  type PlainOp,
  ComponentCode,
  MAX_APP_EDIT_OPS,
} from "./apps/ops/schema.ts";
export type { ApplySlideLayout, CopyComponent, Request } from "./apps/ops/schema.ts";
export {
  COLUMNS,
  GAP_PX,
  MAX_HEIGHT,
  ROW_PX,
  dropRow,
  floatUp,
  freeSpot,
  landing,
  place,
  placementProblems,
  snapHeight,
  stepHeight,
} from "./apps/placement.ts";
export type { Block } from "./apps/placement.ts";
export {
  App,
  AppCan,
  AppId,
  SharedPeople,
  SharedPerson,
  AppKind,
  kindOf,
  AppSummary,
  AppSettingsResult,
  ArchivedApp,
  At,
  CubeDataset,
  DatasetFilter,
  Dataset,
  type DerivedDataset,
  FunctionDataset,
  How,
  PythonDataset,
  HIDDEN,
  HIDDEN_CODE,
  WarehouseDataset,
  SqlDataset,
  DraftInfo,
  FoundApp,
  Input,
  FilterChoice,
  segmentOptions,
  LiveApp,
  SeenDeck,
  Name,
  ComponentId,
  OpenedApp,
  Visibility,
  inputRefProblem,
  isDerived,
  isPython,
  parseRef,
  writeRef,
} from "./apps/schema.ts";
export type { DataComponent } from "./apps/schema.ts";
export {
  WarehouseSource,
  WarehousePreview,
  WarehouseRefresh,
  type WarehousePlacement,
} from "./apps/warehouse.ts";
export {
  CUSTOM_APP_ALLOWED_ACTIONS,
  CUSTOM_APP_RUNTIME,
  MAX_CUSTOM_FILES,
  MAX_CUSTOM_FILE_BYTES,
  MAX_CUSTOM_TOTAL_BYTES,
  CapabilityListDiff,
  CustomApp,
  AppCodePath,
  CardCapabilities,
  CustomCapabilities,
  CustomCheckItem,
  CustomEntryPath,
  CustomFilePath,
  CustomInteractionPath,
  CustomSavedCheck,
  CustomSavedChecks,
  CustomSavedPath,
  CustomTestPath,
  checksToAcknowledge,
  CustomFileStatus,
  CustomReview,
  CustomTableSchema,
  checkTableMigrations,
  diffCapabilities,
  mergePreservedTables,
} from "./apps/custom.ts";
export {
  Workbook,
  WorkbookCell,
  WorkbookReview,
  OutputInfo,
  type NamedRange,
  WorkbookOp,
  WorkbookOps,
  WorkbookCreated,
  WorkbookSaved,
  WorkbookRange,
  SheetId,
  WorkbookSelection,
  WorkbookReading,
  type WorkbookImpact,
  SheetName,
  SHEET_COLUMNS,
  SHEET_ROWS,
  MAX_SHEETS,
  MAX_WORKBOOK_CELLS,
  MAX_WORKBOOK_BYTES,
  type WorkbookSheet,
  troubleWith,
} from "./apps/workbook.ts";
export { position, addressOf, rectangle, addresses, definedReference } from "./apps/coordinates.ts";
export { COMPONENT_TYPES, shrunkTooFar, smallestSize, usualSizeOf } from "./apps/sizes.ts";
export type { Size } from "./apps/sizes.ts";
export {
  BETTER,
  Better,
  Cell,
  ColumnType,
  CubeQuery,
  DOWNLOAD_TIME_LIMIT_MS,
  Filter,
  GRANULARITIES,
  Member,
  QueryInput,
  QueryResult,
  QueryToolInput,
  ROW_LIMIT,
  SQL_ROW_LIMIT,
  STANDARD_GRANULARITIES,
} from "./cube/schema.ts";
export type { Column, DateRange, LoadQuery } from "./cube/schema.ts";
export {
  CalendarResult,
  Day,
  Unit,
  Weekday,
  addDays,
  addUnits,
  daysBetween,
  formatterIn,
  startOf,
  todayIn,
  weekOrigin,
} from "./dates/calendar.ts";
export { Compare, DateRangeValue, dateRangeProblems } from "./dates/expression.ts";
export {
  DatasetDateRange,
  fixedDateRangeProblems,
  isDateInputRef,
  parseFixedDateRange,
} from "./dates/fixed.ts";
export {
  Grain,
  SubDay,
  addMinutes,
  clockIn,
  customMinutes,
  isSubDay,
  minutesOf,
  missingGranularity,
} from "./dates/grain.ts";
export { CommandError, invalidInput } from "./errors.ts";
export type { ErrorCode, Explained } from "./errors.ts";
export { counted, listed } from "./listed.ts";
export { NOTHING, SAME_AS, strict } from "./strict.ts";

export { ICON_NAME, isIconName } from "./icon-name.ts";
export { periodOf, resolveDates } from "./dates/resolve.ts";
export {
  cellLabel,
  COMPARES,
  periodLabel,
  periodName,
  RULE_LABELS,
  ruleText,
  spanWords,
} from "./dates/words.ts";
export type { Bounded, Period as DatePeriod, Resolved, Span } from "./dates/resolve.ts";
export { pieceAt } from "./sql/scan.ts";
export type { SqlParameter, SqlParameters } from "./sql/parameter.ts";
export {
  APP_PACKAGES,
  DIPPER_MODULES,
  importProblem,
  packageOf,
  suppliedBy,
} from "./apps/packages.ts";
export type { CodeKind } from "./apps/packages.ts";
export {
  custom,
  CodeName,
  CodePath,
  CardFilePath,
  ComponentOption,
  ComponentOptions,
  OPTIONS_FILE,
  optionProblem,
  optionValues,
  OptionValue,
} from "./apps/kinds/custom.ts";
export type { CustomComponent } from "./apps/kinds/custom.ts";
export {
  CustomFont,
  CustomFonts,
  MAX_CUSTOM_FONTS,
  customFontsFrom,
  fontNameFromUrl,
  primaryFontFamily,
} from "./apps/fonts.ts";
export {
  SLIDE_WIDTH,
  SLIDE_HEIGHT,
  SLIDE_FONTS,
  SlideId,
  ElementId,
  SlideBox,
  SlideLayoutName,
  SlideTheme,
  isBoldText,
  SLIDE_COMPONENT_WORDS,
  TextElement,
  ComponentElement,
  SlideComponent,
  ShapeElement,
  ImageElement,
  SlideElement,
  Slide,
  Slides,
  SlideCheckIssue,
  SlideFrozen,
  AssetId,
  SlideImage,
  MAX_IMAGE_CHARS,
  deckPictures,
  type SlideLogo,
} from "./apps/slides.ts";
export {
  BRAND_FILE_PREFIX,
  isBrandFile,
  LOGO_MARGIN,
  logoSize,
  SlideBrandFile,
  type SlideFont,
  SlideFontFile,
  withFontFile,
} from "./apps/slides-brand-files.ts";
export { SLIDE_LAYOUTS, buildLayoutElements } from "./apps/slides-layouts.ts";
export { checkSlideDeck, type SlideColumns } from "./apps/slides-check.ts";
export {
  markMissingTokens,
  tokenDatasets,
  resolveMetricSegments,
  type SlideResults,
} from "./apps/slides-tokens.ts";
export {
  CommentRegion,
  CommentAnchor,
  type CommentMessage,
  DeckVisitor,
  SlideCommentThread,
  SlideComments,
  intersectingElementIds,
} from "./apps/slides-comments.ts";
export {
  WorkspaceSlideTheme,
  WorkspaceSlideLibrary,
  WorkspaceSlideLayout,
  EMPTY_SLIDE_LIBRARY,
  libraryProblems,
  starterSlides,
  validateWorkspaceTheme,
  resolveWorkspaceLayouts,
  createSlideFromWorkspaceLayout,
  captureSlideAsLayout,
  layoutElements,
  addLayouts,
  moveLayouts,
  removeLayout,
  freeLayoutId,
  MAX_LAYOUTS,
  type SlideLayoutSource,
  themeColorOrDefault,
  type ResolvedSlideLayout,
} from "./apps/slides-brand.ts";
