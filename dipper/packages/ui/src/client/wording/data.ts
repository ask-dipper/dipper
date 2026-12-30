// What the Data page says, at each level. Its layers keep their names, which are places.
import { wording } from "@dipper/wording";

const DELETES_TABLE =
  "This permanently deletes the table’s data. How your other tables are made doesn’t change.";
const DELETES_TABLE_TECHNICAL =
  "This permanently deletes the warehouse table or view. Nothing in the dbt project changes.";
const REBUILDS =
  "Dipper then makes the table again, so its rows change a little later, once that finishes.";
const REBUILDS_TECHNICAL =
  "Dipper then rebuilds the model, so its table changes once the build finishes.";
const UNMASKS =
  "Publishing takes the personal data mark off this way to split, so everyone who sees it sees its values.";
const UNMASKS_TECHNICAL =
  "Publishing takes the personal data mark off this dimension, so everyone who sees it sees its values.";
const RAW_ROWS = "The first rows, as the tool sent them, personal data included.";

export const DATA = wording({
  // The layers, and what one says when it is empty or fails to load.
  layersNote: {
    text: {
      plain:
        "Only developers, and people given access to all company data, see the tabs beside Cubes",
      technical:
        "Only developers and people with the warehouse scope see models, staging, and raw tables",
    },
  },
  modelsFailed: {
    text: { plain: "Couldn’t load the tables.", technical: "Couldn’t load the models." },
  },
  modelsNone: {
    text: {
      plain: "No tables have been made here yet. Ask Dipper to make one.",
      technical: "This workspace’s dbt project has no marts yet. Ask Dipper to write one.",
    },
  },
  stagingFailed: {
    text: { plain: "Couldn’t load the tables.", technical: "Couldn’t load the staging tables." },
  },
  stagingNone: {
    text: {
      plain: "No tidied-up tables here yet. Turn on a source to get some.",
      technical:
        "Nothing is staged yet. Turn on a source, or add staging models to the dbt project.",
    },
  },
  rawNone: {
    text: {
      plain: "No data has arrived here yet, so there are no tables to look at.",
      technical:
        "No load here says where its rows land yet, so there are no raw tables to look at.",
    },
  },
  rawNotSetUp: {
    text: {
      plain:
        "Raw tables can’t be shown, because the part of Dipper that brings data in isn’t set up here or needs an update. Whoever hosts Dipper can fix this.",
    },
  },
  // One table.
  findModel: { text: { plain: "Find a table", technical: "Find a model" } },
  chooseModel: { text: { plain: "Choose another table", technical: "Choose another model" } },
  findStaging: { text: { plain: "Find a table", technical: "Find a staging table" } },
  chooseStaging: {
    text: { plain: "Choose another table", technical: "Choose another staging table" },
  },
  cleaned: {
    vars: { source: "string" },
    text: {
      plain: "{source} data, tidied up each time new data arrives.",
      technical: "{source} data, cleaned up after each load and ready for your models to read.",
    },
  },
  undescribed: {
    text: {
      plain: "Nobody has described this table’s columns yet. Ask Dipper to describe them.",
      technical:
        "dbt doesn’t describe this model’s columns yet. Describe them in its YAML file and they show here.",
    },
  },
  rawAbout: {
    vars: { load: "string" },
    text: {
      plain: "What {load} sent, before any tidying up.",
      technical: "What the {load} load wrote to the warehouse, before any cleaning.",
    },
  },
  rawRows: {
    critical: true,
    text: { plain: RAW_ROWS, data: RAW_ROWS, technical: RAW_ROWS, engineer: RAW_ROWS },
  },
  rawColumns: {
    text: {
      plain: "The columns, as they arrived.",
      technical: "Columns as the warehouse has them.",
    },
  },
  rawLineage: {
    text: { plain: "Where this data is used.", technical: "Where this table goes downstream." },
  },
  gone: {
    text: {
      plain: "This table isn’t there anymore.",
      technical: "The warehouse no longer has this table.",
    },
  },
  columnChecks: {
    vars: { checks: "string" },
    text: {
      plain: "Dipper checks that every column is {checks}.",
      technical: "dbt checks that every column is {checks}.",
    },
  },
  foundIn: {
    vars: { table: "string", column: "string" },
    text: { plain: "Matches {column} in {table}", data: "Found in {table}.{column}" },
  },
  // How a table is made.
  sql: { text: { plain: "How it’s made", data: "SQL" } },
  lineage: { text: { plain: "Where it’s from", data: "Lineage" } },
  copySql: { text: { plain: "Copy", data: "Copy SQL" } },
  sqlCopied: { text: { plain: "Copied.", data: "SQL copied." } },
  sqlNotCopied: {
    text: {
      plain: "Couldn’t copy. Select the text and copy it yourself.",
      data: "Couldn’t copy. Select the SQL and copy it manually.",
    },
  },
  sqlFailed: {
    text: { plain: "Couldn’t load how it’s made.", data: "Couldn’t load the SQL." },
  },
  sqlConnectors: {
    text: {
      plain: "Dipper looks after this table for you, so how it’s made isn’t kept here.",
      technical:
        "Dipper Connectors manages this staging table. Its SQL isn’t in this workspace’s dbt project.",
    },
  },
  sqlNone: {
    text: {
      plain: "Nothing here says how this table is made.",
      technical: "This model has no SQL file in the workspace’s dbt project.",
    },
  },
  joins: {
    text: {
      plain: "Linked to this cube, so its metrics can be split by these columns.",
      data: "Joins this cube, so its queries can read these columns.",
    },
  },
  noCubes: {
    text: {
      plain: "None of the data here is shared with your groups yet.",
      data: "Your groups can’t see any of the cubes here yet.",
    },
  },
  // Changing a table.
  rebuilds: {
    critical: true,
    text: {
      plain: REBUILDS,
      data: REBUILDS,
      technical: REBUILDS_TECHNICAL,
      engineer: REBUILDS_TECHNICAL,
    },
  },
  cleanup: {
    text: { plain: "Clean up a removed table…", technical: "Clean up removed model…" },
  },
  cleanupTitle: {
    text: {
      plain: "Delete what’s left of a removed table?",
      technical: "Delete a removed model’s leftover table?",
    },
  },
  cleanupAbout: {
    critical: true,
    text: {
      plain: DELETES_TABLE,
      data: DELETES_TABLE,
      technical: DELETES_TABLE_TECHNICAL,
      engineer: DELETES_TABLE_TECHNICAL,
    },
  },
  cleanupName: { text: { plain: "Table name", technical: "Model name" } },
  cleanupChoose: { text: { plain: "Choose a table", technical: "Choose a model" } },
  cleanupStarted: {
    vars: { run: "string" },
    text: {
      plain: "Cleanup started. Follow it in Data health.",
      technical: "Cleanup requested. Find run {run} in Data health.",
    },
  },
  dimensionUnmasks: {
    critical: true,
    text: {
      plain: UNMASKS,
      data: UNMASKS_TECHNICAL,
      technical: UNMASKS_TECHNICAL,
      engineer: UNMASKS_TECHNICAL,
    },
  },
  dimensionSql: { text: { plain: "How it’s worked out", data: "SQL it reads" } },
  // Why a check of a table's draft failed, when it gives no reason of its own.
  stepParse: {
    text: {
      plain: "Dipper couldn’t read how the tables are made",
      technical: "dbt couldn’t read the project",
    },
  },
  stepRules: {
    text: {
      plain: "the draft breaks one of Dipper’s rules for tables",
      technical: "the draft breaks Dipper Connectors’ model checks",
    },
  },
  stepBuild: {
    text: {
      plain: "a table couldn’t be made, or its data failed a check",
      technical: "a model or test failed to build",
    },
  },
  // The map of where data comes from.
  healthHidden: {
    vars: { why: "string" },
    text: {
      plain: "Can’t show what’s up to date: {why}",
      technical: "Load health is hidden: {why}",
    },
  },
  tablesMissing: {
    vars: { why: "string" },
    text: {
      plain: "Some tables may be missing: {why}",
      technical: "Staging tables may be missing: {why}",
    },
  },
  healthAndTables: {
    vars: { why: "string" },
    text: {
      plain: "Can’t show what’s up to date, and some tables may be missing: {why}",
      technical: "Load health is hidden, and staging tables may be missing: {why}",
    },
  },
  rawNotConnected: {
    text: {
      plain: "Data as it first arrives isn’t shown, because Dipper can’t see what’s been loaded.",
      technical:
        "Raw tables are hidden because Dagster isn’t connected. This shows lineage from your files.",
    },
  },
  rawNoAnswer: {
    vars: { why: "string" },
    text: {
      plain: "Data as it first arrives isn’t shown, because Dipper couldn’t check it: {why}",
      technical: "Raw tables are hidden because Dagster didn’t answer: {why}",
    },
  },
  refreshLineage: { text: { plain: "Update this map", data: "Refresh lineage" } },
  explorerScope: { text: { plain: "What the map shows", technical: "Explorer scope" } },
  wholeStack: { text: { plain: "Everything", technical: "Whole stack" } },
  searchStack: { text: { plain: "Search everything", technical: "Search the whole stack" } },
  filterStack: { text: { plain: "Find in everything…", technical: "Filter the whole stack…" } },
});
