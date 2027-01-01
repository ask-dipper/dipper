// Why a command failed, said twice: in exact words, which agents, the CLI, and technical people
// get, and in everyday words for everyone else reading Dipper's own pages (surface.ts picks).
// These are the failures anyone can meet. One only a developer's command gives stays a string where it is thrown.
import { wording, type ValuesOf, type Wording } from "@dipper/wording";
import type { Explained } from "./errors.ts";

const TRY_AGAIN = "Try again in a few minutes. If it keeps happening, tell a developer.";
const SET_DAGSTER = "Set DIPPER_DAGSTER_URL.";
const ASK_HOST = "Whoever hosts Dipper can set this up.";

/** A text about what someone may do or see is written out for every level (`critical`). */
const atEveryLevel = <const P extends string, const T extends string>(plain: P, technical: T) =>
  ({ plain, data: plain, technical, engineer: technical }) as const;

export const FAILURES = wording({
  // The numbers: Cube didn't give them, or the person may not have them.
  cubeTimedOut: {
    text: {
      plain: `The numbers took longer than 2 minutes, so Dipper stopped waiting. Try fewer days. If it keeps happening, tell a developer.`,
      technical: "Cube didn't answer within 2 minutes.",
    },
  },
  cubeUnreachable: {
    vars: { url: "string" },
    text: {
      plain: `Dipper can't get to its numbers right now. ${TRY_AGAIN}`,
      technical: "Can't reach Cube at {url}.",
    },
  },
  cubeRefusedToken: {
    text: {
      plain:
        "Dipper can't get to its numbers because of a problem in how it was set up. Trying again won't help. Tell whoever hosts Dipper.",
      technical:
        "Cube refused Dipper's token. Check that DIPPER_CUBE_SECRET matches the stack's Cube secret and that this machine's clock is right.",
    },
  },
  cubeFailed: {
    vars: { status: "string", message: "string" },
    text: {
      plain: `Dipper couldn't work these numbers out. ${TRY_AGAIN}`,
      technical: "Cube failed ({status}): {message}",
    },
  },
  cubeRefusedQuery: {
    vars: { message: "string" },
    text: {
      plain:
        "Dipper can't work these numbers out the way they were asked for. Change what you asked for, or tell a developer.",
      technical: "{message}",
    },
  },
  cubeNotJson: {
    vars: { status: "string" },
    text: {
      plain: `Dipper got an answer it couldn't read instead of these numbers. ${TRY_AGAIN}`,
      technical: "Cube sent a reply that isn't JSON ({status}).",
    },
  },
  cubeUnreadable: {
    text: {
      plain: `Dipper got an answer it couldn't read instead of these numbers. ${TRY_AGAIN}`,
      technical: "Cube sent a reply Dipper can't read.",
    },
  },
  cubeMembersUnreadable: {
    text: {
      plain: `Dipper couldn't read its list of metrics. ${TRY_AGAIN}`,
      technical: "Cube sent a member list Dipper can't read.",
    },
  },
  columnsChanged: {
    text: {
      plain: "The data changed while Dipper was reading it. Try again.",
      technical: "Cube's columns changed while reading the rows for SQL. Try again.",
    },
  },
  sqlRowsTooSlow: {
    vars: { seconds: "string" },
    text: {
      plain:
        "There is so much data here that reading it took longer than {seconds} seconds. Ask for less, such as fewer days, or weeks instead of days.",
      technical:
        "Reading the rows for the SQL took longer than {seconds} seconds. Narrow the query, or group it more coarsely.",
    },
  },
  notInModel: {
    vars: { members: "string", isNot: "string", suffix: "string" },
    text: {
      plain:
        "This uses something Dipper no longer has, or that was renamed: {members}. Tell a developer, or pick something else.",
      technical: "{members} {isNot} in the Cube model.{suffix}",
    },
  },
  hiddenMembers: {
    critical: true,
    vars: { members: "string", it: "string" },
    text: atEveryLevel(
      "You don't have access to {members}. {it} hidden from the groups you're in.",
      "You can't query {members}. {it} hidden from your groups.",
    ),
  },
  personalProbe: {
    critical: true,
    vars: { members: "string", it: "string" },
    text: atEveryLevel(
      "You can't filter or sort by {members}. {it} personal data, which only people given access to it can see.",
      "You can't filter or sort by {members}. {it} personal data, which only people with the pii scope see.",
    ),
  },
  personalRows: {
    critical: true,
    text: atEveryLevel(
      "You can't download these rows, because they are split by personal data, which only people given access to it can see.",
      "Rows grouped by personal data can't be downloaded or paged for SQL without the pii scope.",
    ),
  },

  // Bringing data in: Dagster didn't answer, or this Dipper has none.
  dagsterTimedOut: {
    vars: { seconds: "string" },
    text: {
      plain: `The part of Dipper that brings data in didn't answer within {seconds} seconds. ${TRY_AGAIN}`,
      technical: "Dagster didn't answer within {seconds} seconds.",
    },
  },
  dagsterUnreachable: {
    vars: { url: "string" },
    text: {
      plain: `Dipper can't reach the part of it that brings data in. ${TRY_AGAIN}`,
      technical: "Can't reach Dagster at {url}.",
    },
  },
  dagsterFailed: {
    vars: { status: "string" },
    text: {
      plain: `The part of Dipper that brings data in had a problem. ${TRY_AGAIN}`,
      technical: "Dagster failed ({status}).",
    },
  },
  dagsterNotJson: {
    text: {
      plain: `The part of Dipper that brings data in gave an answer Dipper couldn't read. ${TRY_AGAIN}`,
      technical: "Dagster sent a reply that isn't JSON.",
    },
  },
  dagsterUnreadable: {
    text: {
      plain: `The part of Dipper that brings data in gave an answer Dipper couldn't read. ${TRY_AGAIN}`,
      technical: "Dagster sent a reply Dipper can't read.",
    },
  },
  noLoads: {
    text: {
      plain: `Dipper isn't set up to bring data in here. ${ASK_HOST}`,
      technical: `Loads aren't set up here. ${SET_DAGSTER}`,
    },
  },
  noResults: {
    text: {
      plain: `Dipper isn't set up to save a function's result here. ${ASK_HOST}`,
      technical:
        "Nothing here loads a function's result. Set DIPPER_FUNCTION_RESULTS_DIR, and FUNCTION_RESULTS_HOST_DIR for Dipper Connectors, to one folder.",
    },
  },
  noRuns: {
    text: {
      plain: `Dipper isn't set up to bring data in here, so there is no history to show. ${ASK_HOST}`,
      technical: `Runs aren't set up here. ${SET_DAGSTER}`,
    },
  },
  noDagster: {
    text: {
      plain: `Dipper isn't set up to bring data in here. ${ASK_HOST}`,
      technical: `Dagster isn't set up here. ${SET_DAGSTER}`,
    },
  },
  notOffered: {
    vars: { command: "string" },
    text: {
      plain: `Dipper doesn't offer {command} here, because it isn't set up to bring data in. ${ASK_HOST}`,
      technical: `{command} isn't offered here, because Dagster isn't connected. ${SET_DAGSTER}`,
    },
  },
  noLookups: {
    text: {
      plain: `Dipper can't look this up, because it isn't set up to bring data in here. ${ASK_HOST}`,
      technical: `This lookup needs Dagster. ${SET_DAGSTER}`,
    },
  },
  noKeyCheck: {
    text: {
      plain: `Dipper can't check this, because it isn't set up to bring data in here. ${ASK_HOST}`,
      technical: `A key check needs Dagster. ${SET_DAGSTER}`,
    },
  },
  noSources: {
    text: {
      plain: `Dipper isn't set up to connect to other tools here. ${ASK_HOST}`,
      technical:
        "Sources aren't set up here. Set DIPPER_CONNECTORS_CONTRACT and DIPPER_SOURCE_SETTINGS_DIR.",
    },
  },
  noSuchRun: {
    vars: { id: "string" },
    text: {
      plain: "Dipper has no record of this load. It may be too old to be kept.",
      technical: "Dagster has no run {id}. run.list gives the runs' ids.",
    },
  },

  // What the person may do.
  roleTooLow: {
    vars: { command: "string", needs: "string", needed: "string" },
    text: {
      plain: "You can't do this. It needs {needed}. Ask an admin if you should have it.",
      technical: "{command} needs {needs}.",
    },
  },
  notForThem: {
    vars: { command: "string", who: "string" },
    text: {
      plain: "You can't do this. It is for {who}.",
      technical: "{command} is for {who}.",
    },
  },
  wrongInput: {
    vars: { problems: "string", takes: "string" },
    text: {
      plain: "Something here isn't filled in the way Dipper needs: {problems}.",
      technical: "{problems}{takes}",
    },
  },
  warehouseClosed: {
    critical: true,
    text: atEveryLevel(
      "Only developers, and people given access to the original data, can look at it.",
      "Only developers and people with the warehouse scope can inspect warehouse tables.",
    ),
  },

  // What this Dipper has.
  noEmail: {
    text: {
      plain: `Email isn't set up for this Dipper, so nothing can be sent there. Choose Inbox instead. ${ASK_HOST}`,
      technical:
        "This Dipper has no email set up, so channel can only be inbox. stack.config names the settings that set email up.",
    },
  },
  warehouseNotSetUp: {
    text: {
      plain: `Dipper isn't set up to show the original data here. ${ASK_HOST}`,
      technical: "Mount the Cube drafts folder to read the warehouse.",
    },
  },
  noDatabase: {
    vars: { what: "string" },
    text: {
      plain: "{what} kept in Dipper's own storage, which isn't available here. Tell a developer.",
      technical:
        "{what} kept in the stack's database, and this Dipper has none open. A developer can check that one is set up with stack.config, and make or update its tables with stack.migrate.",
    },
  },
  proxyDown: {
    text: {
      plain: `Dipper can't reach other tools right now. ${TRY_AGAIN}`,
      technical: "Dipper's outbound proxy isn't running, so it can't reach other tools.",
    },
  },
  proxyNotSetUp: {
    text: {
      plain: `Dipper isn't set up to reach other tools here. ${ASK_HOST}`,
      technical: "Connections need the stack's outbound proxy, which isn't set up here.",
    },
  },
});

type Texts = typeof FAILURES extends Wording<infer M> ? M : never;

const exact = FAILURES.at("engineer");
const plain = FAILURES.at("plain");

/** A failure in both ways of saying it, for `CommandError`, `required`, or `failure`. */
export function said<Name extends keyof Texts>(
  name: Name,
  ...values: ValuesOf<Texts, Name>
): Explained {
  return { message: exact.t(name, ...values), plain: plain.t(name, ...values) };
}
