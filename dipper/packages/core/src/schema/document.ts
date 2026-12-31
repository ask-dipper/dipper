// Shared front matter. Identity and provenance always come from the owning store.
import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";

const selectors = { minItems: 1, maxItems: 100, uniqueItems: true };
const names = Type.Array(
  Type.String({ minLength: 1, maxLength: 128, pattern: "^[a-z][a-z0-9_]*$" }),
  selectors,
);
export const Audience = Type.Object(
  {
    admins: Type.Optional(Type.Literal(true)),
    roles: Type.Optional(Type.Array(Type.Enum(["viewer", "editor", "developer"]), selectors)),
    groups: Type.Optional(names),
    scopes: Type.Optional(names),
    warehouse: Type.Optional(
      Type.Literal(true, {
        description: "Everyone who can read warehouse tables, including developers.",
      }),
    ),
  },
  {
    ...strict,
    minProperties: 1,
    description:
      "Any listed group, exact role, scope or flag matches. Admin is a flag, not a role.",
  },
);
export type Audience = Static<typeof Audience>;

/** Only company documents. Preferences stay private and instructions keep their own triggers. */
export const DeliveryFields = {
  audience: Type.Optional(
    Type.Object(Audience.properties, {
      ...strict,
      minProperties: 1,
      description:
        "Who may read this, in addition to existing access checks. Omit for all otherwise eligible readers.",
    }),
  ),
  activation: Type.Optional(
    Type.Enum(["on_demand", "always"], {
      description:
        "Include in every eligible conversation (always), or find when needed (on_demand, the default).",
    }),
  ),
  alwaysFor: Type.Optional(
    Type.Object(Audience.properties, {
      ...strict,
      minProperties: 1,
      description:
        "Limit automatic inclusion to these readers. Requires always. Others with access can still search.",
    }),
  ),
};
const DeliverySchema = Type.Object(DeliveryFields, strict);
export type Delivery = Static<typeof DeliverySchema>;

export function deliveryOf({
  activation = "on_demand",
  audience,
  alwaysFor,
}: Delivery): Delivery & Required<Pick<Delivery, "activation">> {
  return { activation, ...(audience && { audience }), ...(alwaysFor && { alwaysFor }) };
}

export const Title = Type.String({
  minLength: 1,
  maxLength: 240,
  pattern: "^(?!.*[\\n\\r\\u2028\\u2029\\u0000])\\S(?:.*\\S)?$",
  description: "A short, single-line title in plain words, without a Markdown heading marker.",
});

const labels = { uniqueItems: true, maxItems: 50 };
export const Topics = Type.Array(Title, {
  ...labels,
  description: "Subjects in plain words for grouping related documents. These don't grant access.",
});
export const Aliases = Type.Array(Title, {
  ...labels,
  description: "Other names someone might search for.",
});

export const DocumentFields = {
  title: Title,
  topics: Type.Optional(Topics),
  aliases: Type.Optional(Aliases),
};

/** Inclusive workspace days and UTC instants. Each missing bound leaves that side open. */
export interface DocumentWindow {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly since?: string | undefined;
  readonly until?: string | undefined;
}

function recorded({ since, until }: DocumentWindow, at: string | undefined): boolean {
  if (at === undefined) {
    return since === undefined && until === undefined;
  }
  return (since === undefined || since <= at) && (until === undefined || at <= until);
}

/** Compare using the precision the reader sees. A one-day event supplies its start as its end. */
export function inWindow(
  window: DocumentWindow,
  first: string | undefined,
  last: string | undefined,
  at: string | undefined,
): boolean {
  const { from, to } = window;
  return (
    (to === undefined || first === undefined || first <= to) &&
    (from === undefined || last === undefined || from <= last) &&
    recorded(window, at)
  );
}
