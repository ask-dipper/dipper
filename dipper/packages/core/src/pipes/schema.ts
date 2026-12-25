// What source.pipe.draft takes (concept/connectors.md#the-draft): a custom pipe, as dlt's REST API
// settings for the tool and the hosts it may reach, which Dipper Connectors reads from pipes/<pipe>.yaml in
// the client repo. Settings first: a resource names a Python function only where the settings fall
// short, and its code goes in pipes/<pipe>.py (code.ts). These are Dipper Connectors' own rules (ADRs 0049
// and 0051), checked here so a draft fails before its check does; Dipper Connectors checks them again when
// it reads the files.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { draftBody, Version } from "../drafts/schemas.ts";
import { MAX_CODE } from "./code.ts";

/** A pipe's name, which is its file's, its settings file's, and its scratch dataset's. */
export const PipeName = Type.String({
  pattern: "^[a-z][a-z0-9_]{0,39}$",
  description:
    "The pipe's name, such as gorgias: lowercase letters, digits, and underscores. Its file is pipes/<pipe>.yaml and its key's file <pipe>.json.",
});

/** Input for commands that name one pipe. */
export const NamedPipe = Type.Object({ pipe: PipeName }, { additionalProperties: false });

const SettingName = Type.String({ pattern: "^[a-z][a-z0-9_]{0,39}$" });

/** A secret, named and never written: the value is in the pipe's settings file. */
const Setting = Type.Object(
  { setting: SettingName },
  {
    additionalProperties: false,
    description: "A value from the pipe's key form, by its name, such as { setting: api_token }.",
  },
);

const Auth = Type.Union(
  [
    Type.Object({ type: Type.Literal("bearer"), token: Setting }, { additionalProperties: false }),
    Type.Object(
      {
        type: Type.Literal("api_key"),
        name: Type.String({ description: "The header or query parameter that carries it." }),
        location: Type.Enum(["header", "query"]),
        api_key: Setting,
      },
      { additionalProperties: false },
    ),
    Type.Object(
      {
        type: Type.Literal("http_basic"),
        username: Type.Union([Type.String(), Setting]),
        password: Setting,
      },
      { additionalProperties: false },
    ),
  ],
  { description: "How the pipe signs in. Each secret names a field of its key form." },
);

const Host = Type.String({
  pattern: "^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$",
  maxLength: 253,
  description: "A host the pipe may reach, such as api.gorgias.com.",
});

const Settings = Type.Record(Type.String(), Type.Unknown());

const Resource = Type.Object(
  {
    name: Type.String({ pattern: "^[a-z][a-z0-9_]{0,39}$", description: "Its table's name." }),
    endpoint: Type.Optional(Type.Union([Type.String(), Settings])),
    primary_key: Type.Optional(Type.Union([Type.String(), Type.Array(Type.String())])),
    write_disposition: Type.Optional(Type.Union([Type.String(), Settings])),
    incremental: Type.Optional(Settings),
    python: Type.Optional(
      Type.String({
        pattern: "^[a-z][a-z0-9_]{0,39}$",
        description:
          "Only where the settings can't describe this resource: the function in code that yields its rows, in place of endpoint.",
      }),
    ),
  },
  {
    additionalProperties: true,
    description:
      "One of dlt's REST API resources: its name, its endpoint (path under base_url, params, data_selector, paginator, incremental), and its write_disposition and primary_key. Or, with python, a resource a function yields: its name, python, primary_key, write_disposition, and incremental ({ cursor_path, initial_value }), and nothing else.",
  },
);

const KeyField = Type.Object(
  {
    name: SettingName,
    label: Type.String({ minLength: 1, maxLength: 80, description: "What the form calls it." }),
    description: Type.String({
      minLength: 1,
      maxLength: 300,
      description: "Where the person finds it in the tool, in a sentence.",
    }),
  },
  { additionalProperties: false },
);

export const PipeDraft = Type.Object(
  {
    pipe: PipeName,
    description: Type.String({
      minLength: 1,
      maxLength: 300,
      description: "What the pipe loads, from which tool.",
    }),
    hosts: Type.Array(Host, {
      minItems: 1,
      maxItems: 10,
      description: "Every host the pipe may reach. Requests to any other are refused.",
    }),
    client: Type.Object(
      {
        base_url: Type.String({ description: "An https address on one of the hosts." }),
        auth: Type.Optional(Auth),
        headers: Type.Optional(Type.Record(Type.String(), Type.String())),
        paginator: Type.Optional(Settings),
      },
      { additionalProperties: false },
    ),
    resource_defaults: Type.Optional(Settings),
    resources: Type.Array(Resource, { minItems: 1, maxItems: 50 }),
    keys: Type.Array(KeyField, {
      maxItems: 10,
      description:
        "The key form's fields: one for each setting the sign-in or python.settings names, all secret.",
    }),
    reads: Type.Optional(
      Type.Array(Type.String({ pattern: "^[^\\s?#]+$", maxLength: 500 }), {
        minItems: 1,
        maxItems: 20,
        description:
          "A pipe only reads: Dipper Connectors sends a GET, and a POST only to a path listed here, whole, such as oauth/token or tickets/search. Each is a path under base_url, or an https address at one of hosts. List a POST only when the API's docs say that it changes nothing: a sign-in for a token, a search, a report, or a GraphQL query.",
      }),
    ),
    python: Type.Optional(
      Type.Object(
        { settings: Type.Array(SettingName, { maxItems: 10 }) },
        {
          additionalProperties: false,
          description:
            "The key form's settings the code may name as http.setting(<name>). Dipper Connectors fills each in as it sends the request: the code never holds a key.",
        },
      ),
    ),
    code: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: MAX_CODE,
        description:
          "Python for the resources that name a function, written to pipes/<pipe>.py: one plain generator each, def <function>(http, since=None), that yields rows as dicts or lists of dicts. since is the cursor's last value. http.get(path, params=, headers=) and http.post(path, json=, data=) go through Dipper Connectors to the pipe's hosts with the pipe's sign-in, a POST only to a path in reads, and return status, ok, headers, text, and json(). No dlt, files, sockets, or keys, and only the imports Dipper Connectors allows.",
      }),
    ),
  },
  { additionalProperties: false },
);
export type PipeDraft = Static<typeof PipeDraft>;

/** A draft as it is stored: the pipe with who last changed it and when. */
export const PipeDraftBody = draftBody(PipeDraft);
export type PipeDraftBody = Static<typeof PipeDraftBody>;

/** A saved pipe draft and its version, as draft.get returns it. */
export const KeptPipeDraft = Type.Object({ ...PipeDraftBody.properties, version: Version });
export type KeptPipeDraft = Static<typeof KeptPipeDraft>;

/** The settings the sign-in and the code name, which the key form must hold. */
export function secretsOf(draft: PipeDraft): string[] {
  const values: unknown[] = Object.values(draft.client.auth ?? {});
  const signIn = values.flatMap((value) => (Value.Check(Setting, value) ? [value.setting] : []));
  return [...new Set([...signIn, ...(draft.python?.settings ?? [])])];
}
