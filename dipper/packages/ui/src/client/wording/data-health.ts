// What the Data health page says, at each level.
import { wording } from "@dipper/wording";

const NO_BACKFILL = "Saving an earlier date doesn’t load the older data by itself.";
const NO_BACKFILL_TECHNICAL = "Saving an earlier date does not start a backfill.";

const SENDS =
  "The connector sends its key to {hosts}{code, select, yes { and runs code written for it} other {}}.";
const SENDS_TECHNICAL =
  "The pipe sends its key to {hosts}{code, select, yes { and runs its own Python} other {}}.";

export const DATA_HEALTH = wording({
  // How far back data goes.
  checkingStart: {
    text: {
      plain:
        "Checking the new start date. This can take half a minute, and you can close this window.",
      technical:
        "Dagster is checking the new start date. This can take half a minute, and you can close this window.",
    },
  },
  noBackfill: {
    critical: true,
    text: {
      plain: NO_BACKFILL,
      data: NO_BACKFILL,
      technical: NO_BACKFILL_TECHNICAL,
      engineer: NO_BACKFILL_TECHNICAL,
    },
  },
  runsMade: {
    vars: { runs: "string", one: "string" },
    text: {
      plain:
        "Started. It loads in {runs}, and {one, select, yes {it waits} other {each waits}} its turn.",
      technical:
        "Started. Dagster makes {runs}, and {one, select, yes {it waits} other {each waits}} its turn.",
    },
  },
  // A connector's draft.
  draftsFailed: {
    vars: { why: "string" },
    text: {
      plain: "Couldn’t read the connectors’ drafts: {why}",
      technical: "Couldn’t read the pipes’ drafts: {why}",
    },
  },
  draftPipe: { text: { plain: "Draft connector", technical: "Draft pipe" } },
  // What publishing one does. `code` is yes when it runs code of its own.
  sendsKey: {
    vars: { hosts: "string", code: "string" },
    critical: true,
    text: { plain: SENDS, data: SENDS, technical: SENDS_TECHNICAL, engineer: SENDS_TECHNICAL },
  },
  ownCode: { text: { plain: "Runs code written for it.", technical: "Runs its own Python." } },
  // What checks left in the warehouse.
  checksTitle: { text: { plain: "Test copies", technical: "dbt check tables" } },
  checksAbout: {
    text: {
      plain: "Copies of tables that Dipper made to test a change, and how long each stays.",
      technical: "The scratch tables each draft’s check built, and how long they stay.",
    },
  },
  checksAsOf: {
    vars: { size: "string", sized: "string", when: "string" },
    text: { plain: "{sized, select, yes {{size} in all. } other {}}Checked {when}" },
  },
  checksNotLooked: {
    text: {
      plain: "Dipper hasn’t looked for test copies yet. It looks every six hours.",
      technical:
        "dbt_check_sweep hasn’t reported yet. It runs every six hours, from Dipper Connectors 13.3.0.",
    },
  },
  checksNone: {
    text: { plain: "No test copies are left.", technical: "No check has tables left." },
  },
  checkRunning: { text: { plain: "The test ends", technical: "The check ends" } },
  checkUnmatched: {
    text: {
      plain: "Someone deletes it",
      technical: "Someone runs dbt_check_drop",
    },
  },
  checkNextSweep: {
    text: { plain: "The next cleanup", technical: "The next sweep" },
  },
  checkReportOnly: {
    text: {
      plain: "Someone turns cleanup on",
      technical: "dbt.drop_expired_checks is turned on",
    },
  },
  // Runs.
  startedByBackfill: {
    text: { plain: "Loading older data", technical: "A backfill in Dagster" },
  },
  startedBySensor: {
    vars: { sensor: "string" },
    text: { plain: "An automatic trigger", technical: "Sensor {sensor}" },
  },
  noReason: {
    text: {
      plain: "It didn’t say why. Ask Dipper in the chat to look into it.",
      technical: "Dagster gave no reason. Ask Dipper in the chat to read this run’s log.",
    },
  },
  noReasonNoChat: {
    text: {
      plain: "It didn’t say why. Ask a developer to look into it.",
      technical: "Dagster gave no reason. A developer can read this run’s log with run.logs.",
    },
  },
});
