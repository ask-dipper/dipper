// What the Data health page says, at each level.
import { wording } from "@dipper/wording";

const NO_BACKFILL = "Saving an earlier date doesn’t load the older data by itself.";
const NO_BACKFILL_TECHNICAL = "Saving an earlier date does not start a backfill.";
const REMOVED = "The data was removed, but the reports couldn’t be updated.";
const REMOVED_TECHNICAL = "The data was removed, but the reporting build did not finish.";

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
  // Removing old data, and the reports made from it.
  reportingBuild: { text: { plain: "Reports update", technical: "Reporting build" } },
  trimBuildFailed: {
    critical: true,
    text: {
      plain: REMOVED,
      data: REMOVED,
      technical: REMOVED_TECHNICAL,
      engineer: REMOVED_TECHNICAL,
    },
  },
  retryBuild: {
    text: { plain: "Try updating the reports again", technical: "Retry reporting build" },
  },
  startBuild: { text: { plain: "Update the reports", technical: "Start reporting build" } },
  trimDone: {
    text: {
      plain: "Data removed and reports updated.",
      technical: "Data removed and reports rebuilt.",
    },
  },
  trimWaiting: {
    text: {
      plain: "Data removed. The reports haven’t been updated to match yet.",
      technical: "Data removed. The reports are waiting for a verified build.",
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
