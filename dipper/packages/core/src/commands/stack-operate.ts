// What someone running a stack does before and beside the web server: bring its database up to
// this release, and see which features its settings turn on.
import Type from "typebox";
import { keyStatusOf } from "../ai/settings.ts";
import { TYPESAFE_ORIGIN } from "../ai/schemas.ts";
import { TYPESAFE } from "../ai-presets.ts";
import { defineCommand } from "../command.ts";
import { SchemaUpdate } from "../tables/update.ts";
import { CommandError } from "../errors.ts";
import { Feature } from "../features.ts";
import { NOTHING, strict } from "../strict.ts";

export const stackMigrate = defineCommand({
  name: "stack.migrate",
  description:
    "Creates or updates the tables this Dipper keeps in the stack's database, for developers and admins: usage, pins, routines, and schedules. Run it on a new stack or after an upgrade to use them before the web server has started. It changes nothing when they are up to date. The web server does the same as it starts, and also makes the tables sign-in uses.",
  input: Type.Object(
    {
      checkContext: Type.Optional(
        Type.Literal(true, {
          description:
            "Check stored context instead of migrating. Local CLI only. Returns counts of problems and titles to review, never their contents. No change to data or schema.",
        }),
      ),
    },
    strict,
  ),
  output: SchemaUpdate,
  effects: "write",
  role: "developer",
  orAdmin: true,
  mcp: "developer",
  run: async ({ checkContext }, { migrateStores, surface }) => {
    if (migrateStores === undefined) {
      throw new CommandError(
        "not_set_up",
        "This Dipper has no database set. Set DIPPER_AUTH_DATABASE_URL with the other sign-in settings.",
      );
    }
    if (checkContext === true) {
      if (surface.name !== "cli" || surface.via !== "process") {
        throw new CommandError(
          "forbidden",
          "Run this check on the stack's own machine with the local CLI.",
        );
      }
      return { result: await migrateStores("context") };
    }
    return { result: await migrateStores() };
  },
});

export const stackConfig = defineCommand({
  name: "stack.config",
  description:
    "Lists Dipper's optional features, such as email, Dagster, and code runs, with whether each is set up on this stack and the names of the settings that do it. It never shows a setting's value.",
  guidance:
    "Use when a command says something isn't set up, or someone asks what this Dipper can do.",
  input: NOTHING,
  output: Type.Array(Feature),
  effects: "read",
  role: "developer",
  orAdmin: true,
  orSupport: true,
  mcp: "developer",
  run: async (_input, context) => {
    const { source } = await keyStatusOf(context, TYPESAFE, TYPESAFE_ORIGIN);
    // An admin enters this key while Dipper runs, so the server's settings alone don't say.
    const result = (context.features?.() ?? []).map((feature) =>
      feature.name === "auto_allow"
        ? { ...feature, setUp: source === "saved" || source === "server" }
        : feature,
    );
    return { result };
  },
});
