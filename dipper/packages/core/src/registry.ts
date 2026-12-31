import { appComponentBundle, appComponentGet } from "./commands/app-component.ts";
import { componentCommands } from "./commands/component.ts";
import type { Command, Commands, Context } from "./command.ts";
import type { Envelope, Failure } from "./calls/command.ts";
import type { Surface } from "./calls/caller.ts";
import { accessGet } from "./commands/access.ts";
import { accessList } from "./commands/access-groups.ts";
import { accessPersonInvite } from "./commands/access-invite.ts";
import { accessEdit } from "./commands/access-write.ts";
import {
  routineGet,
  routineGrantAdd,
  routineGrantRevoke,
  routineList,
  routinePause,
  routineRemove,
  routineResume,
  routineRuns,
  routineLend,
  routineTake,
  routineTaskCommands,
} from "./commands/routines.ts";
import {
  conversationInvite,
  conversationLeave,
  conversationPeople,
  conversationPersonRemove,
  personList,
} from "./commands/chat-people.ts";
import {
  conversationAnswerExport,
  conversationAnswerGet,
  conversationRate,
  conversationRatings,
} from "./commands/conversation-answers.ts";
import {
  conversationAnswer,
  conversationCreate,
  conversationGet,
  conversationImageGet,
  conversationList,
  conversationOptions,
  conversationRead,
  conversationRemove,
  conversationSend,
  conversationSet,
  conversationStop,
  conversationWait,
  conversationWithdraw,
} from "./commands/conversations.ts";
import { aiModelList, aiModelsSet, aiModelTest, aiSettingsGet } from "./commands/ai.ts";
import {
  aiKeyRemove,
  aiKeySet,
  aiProviderRemove,
  aiProviderSave,
} from "./commands/ai-providers.ts";
import { aiAsk } from "./commands/ai-ask.ts";
import { answerChart } from "./commands/answer-chart.ts";
import { answerExport } from "./commands/answer-export.ts";
import { answerShow } from "./commands/answer.ts";
import { appAddAnswer } from "./commands/answer-add.ts";
import { appRemove } from "./commands/app-remove.ts";
import { appSummary, appSummaryGet } from "./commands/app-summary.ts";
import { appFolderRename } from "./commands/app-folders.ts";
import { appSet } from "./commands/app-settings.ts";
import {
  appCustomBundle,
  appCustomCheck,
  appCustomCreate,
  appCustomDataset,
  appCustomEdit,
  appCustomGet,
  appCustomQuery,
  appCustomFunction,
} from "./commands/app-custom.ts";
import { customActionCommands } from "./commands/app-custom-actions.ts";
import { appCustomInteract, appCustomTest } from "./commands/app-custom-interact.ts";
import {
  appCustomPrefGet,
  appCustomPrefSet,
  appTableDelete,
  appTableFind,
  appTableInsert,
  appTableInsertMany,
  appTableRestore,
  appTableUpdate,
} from "./commands/app-custom-state.ts";
import {
  appWorkbookCreate,
  appWorkbookEdit,
  appWorkbookRead,
  appWorkbookPreview,
  appWorkbookRefresh,
} from "./commands/app-workbook.ts";
import {
  appCopy,
  appCreate,
  appDiscard,
  appDraftGet,
  appDraftUndo,
  appEdit,
} from "./commands/app-drafts.ts";
import { appCheck } from "./commands/app-check.ts";
import {
  appSlidesBrandGet,
  appSlidesBrandSave,
  appSlidesCheck,
  appSlidesCommentsList,
  appSlidesCommentsSave,
  appSlidesImport,
} from "./commands/app-slides.ts";
import { appHistory, appPublish, appRestoreVersion } from "./commands/app-publish.ts";
import { appFilters } from "./commands/app-filters.ts";
import { appGet, appList } from "./commands/apps.ts";
import { calendarGet } from "./commands/calendar.ts";
import {
  type CatalogContext,
  availableCommands,
  catalogCommands,
  mustBeTheirs,
} from "./commands/catalog.ts";
import { codeCommands } from "./commands/code.ts";
import { contextAlways } from "./commands/context.ts";
import { ContextAlways } from "./chat/context-documents.ts";
import { Value } from "typebox/value";
import {
  contextOpen,
  contextSearch,
  contextVersions,
  contextChanges,
} from "./commands/context-search.ts";
import { contextUpgrade, contextUpgradePreview } from "./commands/context-upgrade.ts";
import { workspaceValidate } from "./commands/workspace-validate.ts";
import {
  datasetDimensions,
  datasetRun,
  exportDataset,
  openDatasetDownload,
} from "./commands/datasets.ts";
import { personalSkillCommands } from "./commands/personal-skills.ts";
import { discover } from "./commands/discover.ts";
import { eventPreview, eventList, eventPublish, eventRemove } from "./commands/events.ts";
import { exportBrowser } from "./commands/export-browser.ts";
import { exportApp } from "./commands/export.ts";
import { hubGet, hubHistory, hubList, hubRemove, hubRestore, hubSave } from "./commands/hubs.ts";
import { inputOptions } from "./commands/inputs.ts";
import { metricList } from "./commands/metrics.ts";
import { metricDraft } from "./commands/metric-drafts.ts";
import { metricHistory, metricRestoreVersion } from "./commands/metric-history.ts";
import { draftKeptCommands } from "./commands/draft.ts";
import { martCommands } from "./commands/marts.ts";
import { lineageBuilds, lineageGet } from "./commands/lineage.ts";
import {
  lineageRefreshApply,
  lineageRefreshGet,
  lineageRefreshList,
  lineageRefreshPreview,
} from "./commands/lineage-refresh.ts";
import { dbtDraft, dbtRemove } from "./commands/dbt.ts";
import { dbtEdit, dbtGet } from "./commands/dbt-edit.ts";
import { dbtCleanup, dbtCleanupList } from "./commands/dbt-cleanup.ts";
import { dbtProjectEdit, dbtProjectGet } from "./commands/dbt-project.ts";
import { dbtProjectCheck, dbtProjectPublish } from "./commands/dbt-prepared.ts";
import { dbtSnapshotGet, dbtSnapshotEdit } from "./commands/dbt-snapshot-edit.ts";
import { dbtSnapshotDraft, dbtSnapshotRemove } from "./commands/dbt-snapshot.ts";
import { dbtSeedEdit } from "./commands/dbt-seed-edit.ts";
import { dbtSeedDraft, dbtSeedRemove } from "./commands/dbt-seed.ts";
import { cubeDraft } from "./commands/cubes.ts";
import { cubeViewEdit, cubeViewGet } from "./commands/cube-view-edit.ts";
import { cubeViewCommands } from "./commands/cube-views.ts";
import { cubeAccessDraft } from "./commands/cube-access.ts";
import { cubeEdit, cubeGet } from "./commands/cube-edit.ts";
import { cubeReview } from "./commands/cube-review.ts";
import { dimensionDraft } from "./commands/dimension-commands.ts";
import { cubeChange } from "./commands/cube-change.ts";
import { modelRemoves } from "./commands/model-removes.ts";
import { modelRename } from "./commands/model-renames.ts";
import { segmentDraft } from "./commands/segment-commands.ts";
import { metricSetWording } from "./commands/metric-wording.ts";
import {
  homeLayoutGet,
  homeLayoutEdit,
  homeStarterSet,
  homeWidgetList,
  homeWidgetGet,
} from "./commands/home-layout.ts";
import { homeAttentionList } from "./commands/home-updates.ts";
import { homeMetricList, homeMetricRun, homeSet } from "./commands/home.ts";
import { pulseGet, pulseMetricRun, pulseSet } from "./commands/pulse.ts";
import { homeMirrorRefresh } from "./commands/home-mirror.ts";
import { homeStepsGet } from "./commands/home-steps.ts";
import { appRecent, pinAdd, pinList, pinRemove } from "./commands/pins.ts";
import { functionCommands } from "./commands/function.ts";
import { queryRun } from "./commands/query.ts";
import { skillPreview, skillPublish, skillRemove } from "./commands/skill-writes.ts";
import { skillResolve } from "./commands/skill-scoped.ts";
import { skillGet, skillList } from "./commands/skills.ts";
import { connectionCommands } from "./commands/connections.ts";
import { connectedAppList, connectedAppRevoke } from "./commands/connected-apps.ts";
import { personFluencySet, personNameSet, whoami } from "./commands/people.ts";
import { sessionList, sessionRevoke } from "./commands/sessions.ts";
import { sourceConnectionNameSet } from "./commands/source-connection-name.ts";
import { sourceSet, sourceTableSet } from "./commands/source-settings.ts";
import { settingsGet, settingsList, settingsSet } from "./commands/settings.ts";
import { themeGet, themePaletteSet, themeSeriesSet } from "./commands/theme.ts";
import {
  mcpChoiceSet,
  mcpLimitSet,
  mcpServerShare,
  mcpList,
  mcpServerAdd,
  mcpServerEdit,
  mcpServerRemove,
} from "./commands/mcp-servers.ts";
import {
  mcpSecretRemove,
  mcpProviderGet,
  mcpSecretSet,
  mcpSignInFinish,
  mcpSignInStart,
  mcpSignOut,
} from "./commands/mcp-sign-in.ts";
import { mcpCall, mcpRead, mcpToolFind, mcpToolGet, mcpToolList } from "./commands/mcp-tools.ts";
import { tokenCreate, tokenList, tokenRevoke } from "./commands/tokens.ts";
import { usageLimitsSet, usageStatus } from "./commands/usage.ts";
import { usageAudit } from "./commands/usage-audit.ts";
import { auditGuard } from "./usage/audit-policy.ts";
import { usageTotals } from "./commands/usage-totals.ts";
import { routineFromDataset, routinePreview } from "./commands/routine-checks.ts";
import { scheduleRun, scheduleStatus } from "./commands/schedule.ts";
import { stackConfig, stackMigrate } from "./commands/stack-operate.ts";
import { viewScreenshot } from "./commands/screenshot.ts";
import { viewOpen } from "./commands/view.ts";
import { webRead } from "./commands/web.ts";
import { feedbackFile } from "./commands/feedback.ts";
import { cubeOrganize } from "./commands/cube-organize.ts";
import { cubeList } from "./commands/cube-list.ts";
import { freshnessList } from "./commands/freshness.ts";
import { dagsterCommands } from "./commands/dagster.ts";
import { loadSchedulePreview, loadScheduleApply } from "./commands/load-calendar.ts";
import { loadHistoryExtend } from "./commands/load-history-extend.ts";
import {
  loadHistoryAdoptApply,
  loadHistoryAdoptPreview,
  loadHistoryAdoptStatus,
} from "./commands/load-history-adopt.ts";
import {
  loadHistoryTrimApply,
  loadHistoryTrimPreview,
  loadHistoryTrimRebuild,
  loadHistoryTrimStatus,
} from "./commands/load-history-trim.ts";
import {
  loadHistory,
  loadHistoryCancel,
  loadHistoryPreview,
  loadHistoryStart,
} from "./commands/load-history.ts";
import { loadList, loadSchedule, loadStart } from "./commands/loads.ts";
import { sourceDataRemove } from "./commands/source-data-remove.ts";
import { sourceDeclare } from "./commands/source-declare.ts";
import { sourceDeclared } from "./commands/source-declared.ts";
import { sourceKeyCheck } from "./commands/source-key-check.ts";
import { sourceKeyList, sourceKeyRemove, sourceKeySet } from "./commands/source-keys.ts";
import {
  sourcePipeDiagnose,
  sourcePipeDiagnoseGet,
  sourcePipeGet,
  sourcePipeList,
} from "./commands/source-pipe-published.ts";
import { sourcePipeRemove } from "./commands/source-pipe-remove.ts";
import { sourcePipeTest } from "./commands/source-pipe-test.ts";
import { sourcePipeDraft } from "./commands/source-pipes.ts";
import { sourceRawLook } from "./commands/source-raw.ts";
import { sourceRemove } from "./commands/source-remove.ts";
import {
  sourceTableAdd,
  sourceTableDataRemove,
  sourceTableOptions,
  sourceTableRemove,
} from "./commands/source-table.ts";
import {
  sourceTableEmptyApply,
  sourceTableEmptyPreview,
  sourceTableEmptyStatus,
} from "./commands/source-table-empty.ts";
import { sourceTableKeyCheck } from "./commands/source-table-key.ts";
import { sourceTables } from "./commands/source-tables.ts";
import { sourceAdd, sourceKeyForm, sourceList } from "./commands/sources.ts";
import { inboxCommands } from "./commands/inbox.ts";
import { docsCommands } from "./commands/docs.ts";
import { templateList, templatePreview } from "./commands/templates.ts";
import { runCommands } from "./commands/runs.ts";
import { stackGet } from "./commands/stack.ts";
import {
  noteCreate,
  noteGet,
  noteHistory,
  noteList,
  notePublish,
  noteRevise,
} from "./commands/notes.ts";
import {
  discoveryConsentGet,
  discoveryConsentSet,
  discoveryDismiss,
  discoverySuggestions,
} from "./commands/discovery.ts";
import {
  memoryBlockRemove,
  memoryEdit,
  memoryForget,
  memoryLearn,
  memoryList,
  memoryReceipt,
  memoryUndo,
} from "./commands/memory.ts";
import { noteErase } from "./commands/note-erase.ts";
import { noteSupersede } from "./commands/note-supersede.ts";
import { noteWithdraw } from "./commands/note-withdraw.ts";
import { subjectInitialize, subjectResolve } from "./commands/subjects.ts";
import { toolkitGet } from "./commands/toolkit.ts";
import { workCommands } from "./commands/work.ts";
import { warehouseCatalog } from "./commands/warehouse-catalog.ts";
import { analysisRun } from "./commands/analysis.ts";
import type { OpenedDownload } from "./commands/csv-download.ts";
import { openWarehouseDownload, warehouseExport } from "./commands/warehouse-export.ts";
import { warehouseGet, warehouseQuery } from "./commands/warehouse.ts";
import { markCrash } from "./crash.ts";
import { browsableOn, forPerson, inTheirWords, refusal, unknownCommand } from "./surface.ts";
import { recorded } from "./usage-record.ts";

/** Every command, for one that runs others, and for work that runs them later. */
export const everyCommand: Commands = {
  run: async (name, input, context) => runCommand(name, input, context),
  find: (name) => byName.get(name),
};

/** Every command, in the order surfaces list them. */
export const commands: readonly Command[] = [
  discover,
  ...personalSkillCommands,
  queryRun,
  answerShow,
  answerExport,
  aiAsk,
  answerChart,
  appAddAnswer,
  ...componentCommands,
  ...functionCommands(everyCommand),
  metricList,
  ...draftKeptCommands,
  metricDraft,
  metricHistory,
  metricRestoreVersion,
  segmentDraft,
  ...modelRemoves,
  cubeAccessDraft,
  cubeGet,
  cubeEdit,
  cubeReview,
  dimensionDraft,
  cubeChange,
  modelRename,
  metricSetWording,
  ...martCommands,
  lineageGet,
  lineageBuilds,
  lineageRefreshGet,
  lineageRefreshPreview,
  lineageRefreshApply,
  lineageRefreshList,
  cubeDraft,
  ...cubeViewCommands,
  cubeViewGet,
  cubeViewEdit,
  dbtDraft,
  dbtGet,
  dbtEdit,
  dbtRemove,
  dbtCleanup,
  dbtCleanupList,
  dbtSnapshotDraft,
  dbtSnapshotGet,
  dbtSnapshotEdit,
  dbtSnapshotRemove,
  dbtProjectGet,
  dbtProjectEdit,
  dbtProjectCheck,
  dbtProjectPublish,
  dbtSeedDraft,
  dbtSeedEdit,
  dbtSeedRemove,
  eventList,
  eventPreview,
  eventPublish,
  eventRemove,
  contextOpen,
  contextSearch,
  contextVersions,
  contextChanges,
  contextUpgradePreview,
  contextUpgrade,
  contextAlways,
  workspaceValidate,
  skillList,
  skillGet,
  skillPreview,
  skillPublish,
  skillRemove,
  skillResolve,
  appList,
  appGet,
  appFilters,
  appSummary,
  appSummaryGet,
  appSet,
  appFolderRename,
  appWorkbookCreate,
  appWorkbookEdit,
  appWorkbookRead,
  appWorkbookPreview,
  appWorkbookRefresh,
  appCustomCreate,
  appCustomEdit,
  appCustomGet,
  appCustomCheck,
  appCustomInteract,
  appCustomTest,
  appCustomBundle,
  appComponentGet,
  appComponentBundle,
  appCustomDataset,
  appCustomQuery,
  appCustomFunction,
  appCustomPrefGet,
  appCustomPrefSet,
  appTableFind,
  appTableInsert,
  appTableInsertMany,
  appTableRestore,
  appTableUpdate,
  appTableDelete,
  appRemove,
  appCopy,
  appCreate,
  appEdit,
  appDraftGet,
  appCheck,
  appSlidesBrandGet,
  appSlidesBrandSave,
  appSlidesCheck,
  appSlidesCommentsList,
  appSlidesCommentsSave,
  appSlidesImport,
  appDraftUndo,
  appDiscard,
  appPublish,
  appHistory,
  appRestoreVersion,
  hubList,
  hubGet,
  hubHistory,
  hubSave,
  hubRemove,
  hubRestore,
  accessGet,
  accessList,
  accessEdit,
  accessPersonInvite,
  inputOptions,
  datasetRun,
  datasetDimensions,
  exportDataset,
  exportApp,
  exportBrowser,
  themeGet,
  themeSeriesSet,
  themePaletteSet,
  settingsList,
  settingsGet,
  settingsSet,
  calendarGet,
  pinAdd,
  pinRemove,
  pinList,
  appRecent,
  routinePreview,
  routineFromDataset,
  routineList,
  routineGet,
  ...routineTaskCommands(everyCommand),
  routinePause,
  routineResume,
  routineRemove,
  routineRuns,
  routineTake,
  routineLend,
  routineGrantAdd,
  routineGrantRevoke,
  conversationOptions,
  conversationList,
  conversationGet,
  conversationCreate,
  conversationSend,
  conversationWait,
  conversationAnswer,
  conversationWithdraw,
  conversationStop,
  conversationRead,
  conversationRemove,
  conversationInvite,
  conversationPeople,
  conversationPersonRemove,
  conversationLeave,
  personList,
  conversationSet,
  conversationImageGet,
  conversationAnswerGet,
  conversationAnswerExport,
  conversationRate,
  conversationRatings,
  homeLayoutGet,
  homeLayoutEdit,
  homeStarterSet,
  homeWidgetList,
  homeWidgetGet,
  homeAttentionList,
  homeMetricList,
  homeMetricRun,
  homeSet,
  pulseGet,
  pulseMetricRun,
  pulseSet,
  homeMirrorRefresh,
  homeStepsGet,
  whoami,
  personNameSet,
  personFluencySet,
  connectedAppList,
  connectedAppRevoke,
  sessionList,
  sessionRevoke,
  ...connectionCommands,
  mcpList,
  mcpServerAdd,
  mcpServerEdit,
  mcpServerRemove,
  mcpLimitSet,
  mcpServerShare,
  mcpChoiceSet,
  mcpToolList,
  mcpToolFind,
  mcpToolGet,
  mcpCall,
  mcpRead,
  mcpSignInStart,
  mcpSignInFinish,
  mcpSignOut,
  mcpProviderGet,
  mcpSecretSet,
  mcpSecretRemove,
  tokenCreate,
  tokenList,
  tokenRevoke,
  webRead,
  feedbackFile,
  freshnessList,
  cubeList,
  cubeOrganize,
  scheduleRun,
  scheduleStatus,
  stackConfig,
  stackGet,
  stackMigrate,
  toolkitGet,
  warehouseCatalog,
  warehouseExport,
  warehouseGet,
  warehouseQuery,
  analysisRun,
  loadList,
  loadStart,
  loadSchedule,
  loadSchedulePreview,
  loadScheduleApply,
  loadHistory,
  loadHistoryExtend,
  loadHistoryAdoptPreview,
  loadHistoryAdoptApply,
  loadHistoryAdoptStatus,
  loadHistoryTrimPreview,
  loadHistoryTrimApply,
  loadHistoryTrimStatus,
  loadHistoryTrimRebuild,
  loadHistoryPreview,
  loadHistoryStart,
  loadHistoryCancel,
  ...runCommands,
  ...workCommands(everyCommand),
  ...dagsterCommands,
  sourceList,
  sourceTables,
  sourceRawLook,
  sourceDeclare,
  sourceDeclared,
  sourceKeyList,
  sourceKeyForm,
  sourceKeySet,
  sourceKeyCheck,
  sourceKeyRemove,
  sourceAdd,
  sourceTableOptions,
  sourceTableKeyCheck,
  sourceSet,
  sourceTableSet,
  sourceConnectionNameSet,
  sourceTableAdd,
  sourceTableRemove,
  sourceTableDataRemove,
  sourceTableEmptyPreview,
  sourceTableEmptyApply,
  sourceTableEmptyStatus,
  sourceRemove,
  sourceDataRemove,
  ...inboxCommands(everyCommand),
  ...docsCommands(commandsFor),
  templateList,
  templatePreview,
  sourcePipeDraft,
  sourcePipeTest,
  sourcePipeList,
  sourcePipeGet,
  sourcePipeDiagnose,
  sourcePipeDiagnoseGet,
  sourcePipeRemove,
  subjectInitialize,
  subjectResolve,
  noteCreate,
  noteGet,
  noteHistory,
  noteList,
  notePublish,
  noteSupersede,
  noteWithdraw,
  noteErase,
  noteRevise,
  discoveryConsentGet,
  discoveryConsentSet,
  discoverySuggestions,
  discoveryDismiss,
  memoryList,
  memoryLearn,
  memoryEdit,
  memoryUndo,
  memoryForget,
  memoryReceipt,
  memoryBlockRemove,
  usageStatus,
  usageTotals,
  usageAudit,
  usageLimitsSet,
  aiSettingsGet,
  aiModelList,
  aiModelsSet,
  aiModelTest,
  aiKeySet,
  aiKeyRemove,
  aiProviderSave,
  aiProviderRemove,
  viewOpen,
  viewScreenshot,
  ...catalogCommands(() => commands),
  ...codeCommands({ run: runCommand, find: (name) => byName.get(name) }),
  ...customActionCommands({ run: runCommand, find: (name) => byName.get(name) }),
];

/** The starting documents are a normal read on the caller's own surface. */
export async function alwaysContextForModel(
  context: Context,
  options: { shared?: boolean | undefined; maskContacts?: boolean | undefined } = {},
): Promise<string | undefined> {
  const result = await runCommand(
    "context.always",
    {
      full: true,
      ...(options.shared === true && { shared: true }),
      ...(options.maskContacts === true && { maskContacts: true }),
    },
    context,
  );
  if (!result.ok || !Value.Check(ContextAlways, result.result)) {
    return undefined;
  }
  return result.result.markdown === "" ? undefined : result.result.markdown;
}

/** Index commands once, so a name always describes the command that runs. */
export function commandIndex(registered: readonly Command[]): ReadonlyMap<string, Command> {
  const index = new Map<string, Command>();
  for (const command of registered) {
    if (index.has(command.name)) {
      throw new Error(`Duplicate command name: ${command.name}`);
    }
    index.set(command.name, command);
  }
  return index;
}

const byName = commandIndex(commands);

/**
 * Look up a command's definition without checking access. Use commandsFor to list what a person
 * can run and runCommand to make a call.
 */
export function commandDefinition(name: string): Omit<Command, "execute"> | undefined {
  return byName.get(name);
}

/** The commands a surface offers, such as the read commands the external MCP lists. */
export function commandsOn(surface: Surface): readonly Command[] {
  return commands.filter((command) => browsableOn(surface, command));
}

/** The catalog for a particular person and their connection. */
export function commandsFor(context: CatalogContext): readonly Command[] {
  return availableCommands(commands, context);
}

/** Throws why this person can't be shown the command: their role or account, or what isn't set up. */
export function requireTheirs(name: string, context: CatalogContext): void {
  mustBeTheirs(commands, name, context);
}

/** Runs a command by name with unchecked input, as every surface does. */
export async function runCommand(
  name: string,
  input: unknown,
  context: Context,
): Promise<Envelope> {
  return call({ name, input, context }, async (command, current) => {
    // The trusted operation key belongs to this call alone, never a nested command.
    const { operationId, ...child } = current;
    const guard = auditGuard(command, input, current);
    const as = {
      ...child,
      beforeEffect: guard?.beforeEffect,
      auditOperation: guard?.operation,
      auditDetails: guard?.details,
      confirmRemoval: guard?.confirmRemoval,
    };
    return forPerson(await command.execute(input, as, guard?.execute), current);
  });
}

/**
 * export.dataset for a surface that sends the CSV as it is written, such as the web server. A
 * failure before the first piece comes back as a failure envelope.
 */
export async function downloadDataset(
  input: unknown,
  context: Context,
  delivery?: "response",
): Promise<OpenedDownload> {
  return download(exportDataset.name, openDatasetDownload, { input, context, delivery });
}

/** warehouse.export, sent the same way. */
export async function downloadWarehouse(
  input: unknown,
  context: Context,
  delivery?: "response",
): Promise<OpenedDownload> {
  return download(warehouseExport.name, openWarehouseDownload, { input, context, delivery });
}

async function download(
  name: string,
  open: typeof openDatasetDownload,
  asked: { input: unknown; context: Context; delivery: "response" | undefined },
): Promise<OpenedDownload> {
  const { input, context, delivery } = asked;
  const opened = await call({ name, input, context }, async (_command, current) =>
    open(input, current, delivery),
  );
  return opened.ok ? opened : inTheirWords(opened, context);
}

/**
 * Every command call on every surface passes through here once, so the surface's rules apply to
 * each, and each is recorded as a usage event: its command, person, surface, app, time taken, and
 * outcome (usage-record.ts). A name that isn't a command is whatever the caller typed, so it
 * isn't recorded, and neither is the app of a call that failed, for the same reason. An error it
 * throws, which is a bug, is marked with the command for the log (crash.ts).
 */
async function call<T extends { readonly ok: boolean }>(
  { name, input, context }: { name: string; input: unknown; context: Context },
  run: (command: Command, current: Context) => Promise<T>,
): Promise<T | Failure> {
  const command = byName.get(name);
  if (command === undefined) {
    return unknownCommand(name, context.surface);
  }
  try {
    return await recorded<T | Failure>(
      { command: name, input, context },
      async (current) => refusal(command, current, input) ?? run(command, current),
    );
  } catch (error) {
    markCrash(name, error);
    throw error;
  }
}
