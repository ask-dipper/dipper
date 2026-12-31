// A card drawn by code (concept/custom-components.md): code written for its app, in the app's folder
// beside app.yaml, or a component everyone here shares, by name. Dipper runs the datasets the card
// names and passes the code their results.
import Type, { type Static } from "typebox";
import { strict } from "../../strict.ts";
import { APP_CODE, CardCapabilities } from "../custom.ts";
import { answerTitle, common, Field, Name, Title, titled, type KindFacts } from "./parts.ts";

const TYPE = "custom";
const FOLDER = "[a-z][a-z0-9-]{0,47}";
const PART = "[A-Za-z0-9_-]+";
/** The folders above a file. Packages are Dipper's own, so a component has no node_modules. */
const FOLDERS = `(?:(?!node_modules/)${PART}/)*`;

/** A component's folder under the app's components/, such as channel-bubbles. */
export const CodeName = Type.String({
  pattern: `^${FOLDER}$`,
  description: "The code's folder under components/, such as channel-bubbles.",
});

/** A file in the component's folder. */
export const CodePath = Type.String({
  pattern: `^${FOLDERS}${PART}\\.(?:tsx|ts|jsx|js|css|json)$`,
  maxLength: 120,
  description: "A file in the component's folder, such as index.tsx or parts/row.tsx.",
});

/**
 * A file in a grid app's folder that its cards' code is made of: a component's own, such as
 * components/channel-bubbles/index.tsx, or a function or a table they share.
 */
export const CardFilePath = Type.String({
  pattern: `^(?:components/${FOLDER}/${FOLDERS}${PART}\\.(?:tsx|ts|jsx|js|css|json)|${APP_CODE})$`,
  maxLength: 180,
});

const SHARED = "workspace\\.[a-z][a-z0-9_]{0,63}";

/** A component everyone here shares, named as a workspace function is. */
export const SharedComponentName = Type.String({
  pattern: `^${SHARED}$`,
  description:
    "The component's name, workspace. and then lowercase words, such as workspace.channel_bubbles.",
});

/** The file every shared component starts from. */
export const SHARED_ENTRY = "index.tsx";

/** The file in a component's folder that declares its options. */
export const OPTIONS_FILE = "options.json";

/** What a card sets an option to. */
export const OptionValue = Type.Union([
  Type.String({ maxLength: 500 }),
  Type.Number(),
  Type.Boolean(),
]);
export type OptionValue = Static<typeof OptionValue>;

const CardOptions = Type.Optional(
  Type.Record(Name, OptionValue, {
    ...strict,
    maxProperties: 24,
    description: "This card's settings, over the defaults the code's options.json gives.",
  }),
);

const schema = Type.Object(
  {
    ...common,
    type: Type.Literal(TYPE, {
      description: "A card drawn by code, when no other kind fits.",
    }),
    source: Type.String({
      pattern: `^(?:components/${FOLDER}/${FOLDERS}${PART}\\.(?:tsx|ts|jsx|js)|${SHARED})$`,
      maxLength: 180,
      description:
        "A shared component from app.component.list, such as workspace.channel_bubbles, or this app's own entry file, such as components/channel-bubbles/index.tsx. For the app's own code, write it with component.code first in the same edit.",
    }),
    dataset: Type.Optional({
      ...Name,
      description: "The main dataset, whose result is the code's data and the card's CSV.",
    }),
    also: Type.Optional(
      Type.Array(Name, {
        maxItems: 12,
        uniqueItems: true,
        description: "Other datasets the code reads, by name under datasets.",
      }),
    ),
    sets: Type.Optional(
      Type.Array(Name, {
        maxItems: 12,
        uniqueItems: true,
        description: "The inputs the code may change with setInput.",
      }),
    ),
    options: CardOptions,
    capabilities: Type.Optional(CardCapabilities),
  },
  strict,
);
export type CustomComponent = Static<typeof schema>;

/** An answer belongs to no app, so only a component everyone here shares can draw one. */
const answer = Type.Object(
  {
    type: Type.Literal(TYPE),
    source: SharedComponentName,
    title: answerTitle,
    options: CardOptions,
  },
  {
    ...strict,
    description:
      "A component everyone here shares, from app.component.list, with a column for each option of type field it needs.",
  },
);

const types: Readonly<Record<CustomComponent["type"], KindFacts>> = {
  custom: { smallest: { w: 2, h: 6 }, usual: { w: 6, h: 16 } },
};

type Sourced = Pick<CustomComponent, "source">;

/** The shared component that draws the card, or undefined when the app's own code does. */
const sharedOf = ({ source }: Sourced): string | undefined =>
  source.startsWith("components/") ? undefined : source;

/** The folder of the app's own code, such as channel-bubbles, or undefined for a shared component. */
const folderOf = ({ source }: Sourced): string | undefined =>
  source.startsWith("components/") ? source.split("/")[1] : undefined;

/** The entry file within the component's folder, such as index.tsx. */
const entryOf = (component: Sourced): string =>
  folderOf(component) === undefined ? SHARED_ENTRY : component.source.split("/").slice(2).join("/");

/** The card as an answer has it. */
const answerOf = ({
  source,
  options,
  capabilities: _capabilities,
  ...card
}: CustomComponent): Static<typeof answer> => ({
  type: TYPE,
  source,
  ...titled(card),
  ...(options === undefined ? {} : { options }),
});

export const custom = {
  schema,
  answer,
  answerOf,
  types,
  is: (component: { readonly type: string }): component is CustomComponent =>
    component.type === TYPE,
  /** The datasets it reads, the main one first. */
  datasets: ({ dataset, also = [] }: CustomComponent): string[] => [
    ...new Set([...(dataset === undefined ? [] : [dataset]), ...also]),
  ],
  sharedOf,
  folderOf,
  entryOf,
};

const described = {
  title: { ...Title, description: "The setting's name in the card's Edit menu." },
  help: Type.Optional(Type.String({ maxLength: 200 })),
};

/** One setting a component's code declares, which editors change in the card's Edit menu. */
export const ComponentOption = Type.Union([
  Type.Object(
    {
      ...described,
      type: Type.Literal("text"),
      default: Type.Optional(Type.String({ maxLength: 500 })),
    },
    strict,
  ),
  Type.Object(
    {
      ...described,
      type: Type.Literal("number"),
      default: Type.Optional(Type.Number()),
      min: Type.Optional(Type.Number()),
      max: Type.Optional(Type.Number()),
    },
    strict,
  ),
  Type.Object(
    { ...described, type: Type.Literal("on_off"), default: Type.Optional(Type.Boolean()) },
    strict,
  ),
  Type.Object(
    {
      ...described,
      type: Type.Literal("choice"),
      choices: Type.Array(Type.String({ minLength: 1, maxLength: 80 }), {
        minItems: 1,
        maxItems: 40,
        uniqueItems: true,
      }),
      default: Type.Optional(Type.String()),
    },
    strict,
  ),
  Type.Object(
    {
      ...described,
      type: Type.Literal("field"),
      default: Type.Optional(Field),
      required: Type.Optional(
        Type.Boolean({
          description:
            "Whether the code can't draw without it. A shared component names each column it needs this way, so any dataset with such columns works.",
        }),
      ),
    },
    { ...strict, description: "A column of the main dataset." },
  ),
]);
export type ComponentOption = Static<typeof ComponentOption>;

/** What options.json holds: each option by the name the code reads it under. */
export const ComponentOptions = Type.Record(Name, ComponentOption, {
  ...strict,
  maxProperties: 24,
});
export type ComponentOptions = Static<typeof ComponentOptions>;

function numberProblem(
  option: Extract<ComponentOption, { type: "number" }>,
  value: OptionValue,
): string | undefined {
  const { min = -Infinity, max = Infinity } = option;
  if (typeof value !== "number") {
    return "needs a number";
  }
  return value < min || value > max ? `needs a number ${rangeOf(min, max)}` : undefined;
}

function rangeOf(min: number, max: number): string {
  if (max === Infinity) {
    return `of ${String(min)} or more`;
  }
  return min === -Infinity ? `of ${String(max)} or less` : `from ${String(min)} to ${String(max)}`;
}

const WORDS = { text: "text", field: "a field's name" } as const;

/** Why the value doesn't suit the option, such as "needs a number", or undefined when it does. */
export function optionProblem(option: ComponentOption, value: OptionValue): string | undefined {
  switch (option.type) {
    case "number":
      return numberProblem(option, value);
    case "on_off":
      return typeof value === "boolean" ? undefined : "needs true or false";
    case "choice":
      return option.choices.some((choice) => choice === value)
        ? undefined
        : `needs one of ${option.choices.join(", ")}`;
    case "text":
    case "field":
      return typeof value === "string" ? undefined : `needs ${WORDS[option.type]}`;
  }
}

/** Every option's value for the card: what it sets, then the default, then null. */
export function optionValues(
  declared: ComponentOptions,
  set: CustomComponent["options"] = {},
): Record<string, OptionValue | null> {
  return Object.fromEntries(
    Object.entries(declared).map(([name, option]) => {
      const own = Object.hasOwn(set, name) ? set[name] : undefined;
      return [name, own ?? option.default ?? null];
    }),
  );
}
