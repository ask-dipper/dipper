// Dipper's part of a client's Cube configuration (docs/cube-conventions.md#connection). The stack
// mounts this file at /stack/cube/dipper.js, and the client's cube.js spreads it into its own
// settings: `...require("/stack/cube/dipper.js")({ model: "/cube/conf/model" })`.
const { existsSync, readdirSync, readFileSync, statSync } = process.getBuiltinModule("node:fs");
const { join, relative } = process.getBuiltinModule("node:path");

// What Dipper needs besides the warehouse and the groups.
// Cube compiles the model once and keeps it, so each request asks whether a model file changed,
// and Cube compiles again when one did. And a request whose token names a draft gets the model
// with the draft's files laid over it, so Dipper can run a metric nobody has published without
// the live model ever holding it (concept/metrics.md#adding-a-metric).
//
// The stack mounts the folder Dipper writes drafts to here, read-only. Each draft is a folder
// named by its id, holding whole model files by their path in the model folder.
const DRAFTS = "/cube/conf/drafts";
// Dipper names a draft with a random id. Anything else in a token names no draft.
const DRAFT_ID = /^[a-z0-9-]{8,64}$/;

/** Every file under a folder, by its full path. */
const filesIn = (folder) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));

/** The folder of the draft a request's token names, when Dipper has written one by that id. */
const draftOf = (context) => {
  const id = context?.securityContext?.draft;
  if (typeof id !== "string" || !DRAFT_ID.test(id)) {
    return undefined;
  }
  const folder = join(DRAFTS, id);
  if (!existsSync(folder)) {
    throw new Error("Dipper's Cube draft is no longer available.");
  }
  return folder;
};

/** The model's files, and after them the draft's, which replace the model's of the same name. */
const sourcesIn = (model) => (context) => {
  const draft = draftOf(context);
  const drafted = draft === undefined ? [] : filesIn(draft);
  return [
    ...filesIn(model).map((path) => ({ path, name: relative(model, path) })),
    ...drafted.map((path) => ({ path, name: relative(draft, path) })),
  ];
};

/**
 * The settings for a model folder. A client that sets one of these itself, such as
 * contextToAppId for its own tenants, must combine the two by hand.
 */
module.exports = ({ model }) => {
  const sources = sourcesIn(model);
  return {
    // Each draft compiles apart from the model everyone else queries.
    contextToAppId: (context) => {
      const draft = draftOf(context);
      return draft === undefined ? "dipper_live" : `dipper_draft_${relative(DRAFTS, draft)}`;
    },
    // Every file with its size and the time it last changed. Cube compiles again when it differs.
    schemaVersion: (context) =>
      sources(context)
        .map(({ path }) => {
          const { size, mtimeMs } = statSync(path);
          return `${path}:${size}:${mtimeMs}`;
        })
        .sort()
        .join("|"),
    repositoryFactory: (context) => ({
      dataSchemaFiles: async () => {
        const files = new Map(
          sources(context).map(({ path, name }) => [name, readFileSync(path, "utf8")]),
        );
        return [...files].map(([fileName, content]) => ({ fileName, content }));
      },
    }),
  };
};
