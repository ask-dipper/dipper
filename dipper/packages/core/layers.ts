// The layers of src/, lowest first, which keep its folders importing one way: an area, a folder of
// src/ or a file beside them, imports only from its own layer and the ones before it. Areas in one
// layer may import each other, as long as they form no loop. Tests may import anything.
// `pnpm check:layers` (scripts/checks/layers.ts) holds the code to it. Put a new area in the layer
// that describes it and that its imports allow.

export interface Layer {
  readonly name: string;
  /** What puts an area in this layer. */
  readonly why: string;
  /** Folders, which end in a slash, and files at the root of src/. */
  readonly areas: readonly string[];
}

/** An import of a higher layer that stays, by its exact files, and why. Only the user adds one. */
export interface LayerException {
  readonly from: string;
  readonly to: string;
  readonly why: string;
}

export const LAYERS: readonly Layer[] = [
  {
    name: "base",
    why: "Small helpers, dates, and the server's settings, which know nothing else of Dipper.",
    areas: [
      "ai-presets.ts",
      "command-envelope.ts",
      "config.ts",
      "dates/",
      "deep-freeze.ts",
      "duration.ts",
      "errors.ts",
      "failure-words.ts",
      "gate.ts",
      "in-turn.ts",
      "json.ts",
      "kept.ts",
      "listed.ts",
      "main-thread.ts",
      "markdown.ts",
      "native/",
      "parse.ts",
      "privacy/",
      "private-files.ts",
      "remembered.ts",
      "schema/",
      "shared-work.ts",
      "stack-database.ts",
      "strict.ts",
      "text-rank.ts",
      "upstream.ts",
      "version.ts",
      "warehouse-settings.ts",
    ],
  },
  {
    name: "foundations",
    why: "Who is calling, the command machinery, and where Dipper keeps things: the repo and its database.",
    areas: [
      "access/",
      "asks.ts",
      "brand-context.ts",
      "calls/",
      "crash.ts",
      "db/",
      "discovery/",
      "drafts/",
      "email.ts",
      "kernel/",
      "keychain/",
      "memory/",
      "notes/",
      "past-limit.ts",
      "repo/",
      "schedule/",
      "surface.ts",
      "tasks/",
      "toolkit/",
      "typesafe/",
      "usage/",
      "web/",
    ],
  },
  {
    name: "data",
    why: "Reads the Cube model and the warehouse, and runs queries over them.",
    areas: [
      "cube/",
      "derived/",
      "events/",
      "geo/",
      "marts/",
      "model/",
      "query/",
      "repo-validation.ts",
      "sandbox/",
      "terms/",
      "warehouse/",
    ],
  },
  {
    name: "loading",
    why: "Brings data in and builds its tables: sources, pipes, loads, Dagster and dbt.",
    areas: ["dagster/", "dbt/", "loads/", "pipes/", "sources/"],
  },
  {
    name: "client settings",
    why: "What a client sets in dipper.config.yaml, and the AI models it chooses there.",
    areas: ["ai/", "ai-calls/", "client-config/"],
  },
  {
    name: "apps",
    why: "What people build and open: apps, hubs, functions, skills, templates and the guide.",
    areas: [
      "apps/",
      "functions/",
      "guide/",
      "hubs/",
      "library/",
      "skills/",
      "templates/",
      "theme/",
    ],
  },
  {
    name: "assistant",
    why: "What works for a person around their apps: chat, Home, the inbox and routines.",
    areas: [
      "auto-allow.ts",
      "chat/",
      "chat-steps.ts",
      "connections/",
      "feedback/",
      "github/",
      "home/",
      "hosts/",
      "inbox/",
      "lineage/",
      "mcp/",
      "routines/",
      "settings/",
    ],
  },
  {
    name: "model edits",
    why: "Changes to the Cube model, which look for what uses it in every layer before this one.",
    areas: [
      "cubes/",
      "dimensions/",
      "metrics/",
      "model-rename.ts",
      "model-use-names.ts",
      "model-uses.ts",
    ],
  },
  {
    name: "whole workspace",
    why: "Names every area at once: the whole context and its stores, their tables, and the repo's check.",
    areas: ["command.ts", "features.ts", "store-types.ts", "tables/", "validate-repo.ts"],
  },
  {
    name: "commands",
    why: "The commands people run, and the list of them.",
    areas: ["commands/", "registry.ts", "usage-record.ts"],
  },
  {
    name: "entry",
    why: "Opens the real stores, runs the commands, and exports what other packages use.",
    areas: [
      "browser.ts",
      "context.ts",
      "followed.ts",
      "index.ts",
      "passes/",
      "reply-for-model.ts",
      "stores.ts",
      "test/",
    ],
  },
];

/**
 * Any area may import this file's types, because the whole Context still names every area. Running
 * its code follows the layers: code that needs only the command machinery takes it from calls/.
 */
export const TYPES_FROM_ANYWHERE = "command.ts";

export const EXCEPTIONS: readonly LayerException[] = [];
