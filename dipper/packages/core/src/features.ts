// Which of Dipper's optional features this stack's settings turn on, for stack.config. It says
// only whether each is set up and the names of the settings that do it, never a value.
import Type, { type Static } from "typebox";
import { AI_PRESETS } from "./ai-presets.ts";
import type { Config } from "./config.ts";

export const Feature = Type.Object({
  name: Type.String(),
  about: Type.String({ description: "What works once it is set up." }),
  setUp: Type.Boolean(),
  settings: Type.Array(Type.String(), {
    description: "The settings that set it up, by name: variables, or keys of dipper.config.yaml.",
  }),
});
export type Feature = Static<typeof Feature>;

interface Known {
  readonly name: string;
  readonly about: string;
  readonly settings: readonly string[];
  readonly isSet: (config: Config) => boolean;
}

const FEATURES: readonly Known[] = [
  {
    name: "sign_in",
    about: "People sign in, and the stack's database keeps pins, routines, and usage.",
    settings: ["DIPPER_AUTH_SECRET", "DIPPER_AUTH_DATABASE_URL"],
    isSet: ({ auth }) => auth !== undefined,
  },
  {
    name: "google_sign_in",
    about: "People sign in with Google.",
    settings: ["DIPPER_GOOGLE_CLIENT_ID", "DIPPER_GOOGLE_CLIENT_SECRET"],
    isSet: ({ auth }) => auth?.google !== undefined,
  },
  {
    name: "email",
    about: "Dipper emails sign-in links, invites, and alerts.",
    settings: ["DIPPER_POSTMARK_TOKEN", "DIPPER_EMAIL_FROM"],
    isSet: ({ auth }) => auth?.email !== undefined,
  },
  {
    name: "web_app",
    about: "A web server serves the app, and pages export as images.",
    settings: ["DIPPER_WEB_URL"],
    isSet: ({ webUrl }) => webUrl !== undefined,
  },
  {
    name: "public_address",
    about: "People reach the web app from other machines.",
    settings: ["DIPPER_PUBLIC_URL"],
    isSet: ({ publicUrl }) => publicUrl !== undefined,
  },
  {
    name: "data_folder",
    about: "Drafts, conversations, attached files, and the Home mirror are kept.",
    settings: ["DIPPER_DATA_DIR"],
    isSet: ({ dataDir }) => dataDir !== undefined,
  },
  {
    name: "loads",
    about: "Dipper lists and starts loads and builds through Dagster.",
    settings: ["DIPPER_DAGSTER_URL"],
    isSet: ({ dagsterUrl }) => dagsterUrl !== undefined,
  },
  {
    name: "sources",
    about: "Dipper adds sources, saves their keys, and writes pipes.",
    settings: ["DIPPER_CONNECTORS_CONTRACT", "DIPPER_SOURCE_SETTINGS_DIR"],
    isSet: ({ sources }) => sources !== undefined,
  },
  {
    name: "function_results",
    about: "A table a function returns is saved in the warehouse.",
    settings: ["DIPPER_FUNCTION_RESULTS_DIR", "DIPPER_DAGSTER_URL"],
    isSet: ({ resultsDir, dagsterUrl }) => resultsDir !== undefined && dagsterUrl !== undefined,
  },
  {
    name: "release_notes",
    about: "Dipper shows what newer Dipper Connectors releases change.",
    settings: ["DIPPER_CONNECTORS_CHANGELOG"],
    isSet: ({ connectorsChangelog }) => connectorsChangelog !== undefined,
  },
  {
    name: "code_runs",
    about: "Dipper runs Python functions and agents' scripts in a sandbox.",
    settings: ["DIPPER_SANDBOX_IMAGE", "DIPPER_SANDBOX_RUNTIME"],
    isSet: ({ sandbox }) => sandbox !== undefined,
  },
  {
    name: "web_reading",
    about: "Dipper reads web pages through the stack's outbound proxy.",
    settings: ["DIPPER_OUTBOUND_PROXY_URL"],
    isSet: ({ outboundProxyUrl }) => outboundProxyUrl !== undefined,
  },
  {
    name: "mcp_servers",
    about: "Dipper uses the tools of outside MCP servers, through the same proxy.",
    settings: ["DIPPER_OUTBOUND_PROXY_URL"],
    isSet: ({ outboundProxyUrl }) => outboundProxyUrl !== undefined,
  },
  {
    name: "server_ai_keys",
    about: "The server has its own key for an AI provider, beside the keys admins enter.",
    settings: AI_PRESETS.flatMap(({ envVars }) => envVars),
    isSet: ({ aiServerKeys }) => aiServerKeys !== undefined,
  },
  {
    name: "server_ai_limit",
    about: "Whoever hosts Dipper has said what a month on the server's own AI keys may cost.",
    settings: ["DIPPER_AI_HOST_LIMIT"],
    isSet: ({ aiHostLimit }) => aiHostLimit !== undefined,
  },
  {
    name: "private_ai_providers",
    about: "An AI provider may be on the server's private network.",
    settings: ["DIPPER_AI_PRIVATE_HOSTS"],
    isSet: ({ aiPrivateHosts }) => aiPrivateHosts !== undefined,
  },
  {
    name: "feedback_issues",
    about: "feedback.file files issues with the Dipper team.",
    settings: ["DIPPER_FEEDBACK_GITHUB_TOKEN", "DIPPER_FEEDBACK_GITHUB_REPO"],
    isSet: ({ feedback }) => feedback !== undefined,
  },
  {
    name: "auto_allow",
    about:
      "Chat skips its question when the person's message already asked for the change. An admin can enter TypeSafe's key with ai.key.set instead.",
    settings: ["DIPPER_TYPESAFE_API_KEY"],
    isSet: ({ decisions }) => decisions !== undefined,
  },
];

/** Each optional feature, and whether the settings turn it on. */
export function featuresOf(config: Config, client: { readonly chat: boolean }): Feature[] {
  return [
    ...FEATURES.map(({ name, about, settings, isSet }) => ({
      name,
      about,
      setUp: isSet(config),
      settings: [...settings],
    })),
    {
      name: "ai_model",
      about:
        "Chat, routines, and dynamic summaries work. An admin chooses it, and turns chat off and on, with ai.models.set.",
      setUp: client.chat,
      settings: ["models"],
    },
  ];
}
