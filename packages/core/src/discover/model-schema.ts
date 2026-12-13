import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { PublishedBy, ConnectorSource } from "./connector-schema.ts";

const Text = Type.String();
const Member = Type.Object({ name: Text, title: Text, definition: Text }, strict);
const Question = Type.Object({ question: Text, usual: Text }, strict);
const Change = Type.Object(
  { path: Text, change: Type.Enum(["Different", "Missing"] as const) },
  strict,
);
export type Change = Static<typeof Change>;
const Input = Type.Object(
  {
    source: Text,
    title: Text,
    connector: Type.Optional(Text),
    keyGroup: Type.Optional(Text),
    active: Type.Boolean(),
    key: ConnectorSource.properties.key,
    form: Type.Boolean(),
    tables: Type.Array(Text),
    available: Type.Boolean(),
  },
  strict,
);
export type ModelInput = Static<typeof Input>;

export const ModelView = Type.Object(
  {
    id: Text,
    title: Text,
    installed: Type.Boolean(),
    canEnterKeys: Type.Boolean(),
    status: Type.Enum([
      "Setup unavailable",
      "Ready for setup",
      "Installed",
      "Missing requirements",
      "Update available",
    ] as const),
    skill: Type.Optional(Text),
    reason: Type.Optional(Text),
    published: Type.Optional(PublishedBy),
    inputs: Type.Array(Input),
    outputs: Type.Array(Text),
    changes: Type.Array(Change),
    questions: Type.Array(Question),
    metrics: Type.Array(Member),
    splits: Type.Array(Member),
    current: Type.Array(Member),
    enables: Type.Array(Type.Object({ id: Text, title: Text }, strict)),
  },
  strict,
);
export type ModelView = Static<typeof ModelView>;
