// A card drawn by code written for its app (concept/custom-components.md). Dipper runs the datasets
// it names and passes the code their results. The code is in the app's folder beside app.yaml.
import Type, { type Static } from "typebox";
import { strict } from "../../strict.ts";
import { common, Field, Name, Title, type KindFacts } from "./parts.ts";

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

/** The same file under the app's folder, such as components/channel-bubbles/index.tsx. */
export const ComponentFilePath = Type.String({
  pattern: `^components/${FOLDER}/${FOLDERS}${PART}\\.(?:tsx|ts|jsx|js|css|json)$`,
  maxLength: 180,
});

/** The file in a component's folder that declares its options. */
export const OPTIONS_FILE = "options.json";

/** What a card sets an option to. */
export const OptionValue = Type.Union([
  Type.String({ maxLength: 500 }),
  Type.Number(),
  Type.Boolean(),
]);
export type OptionValue = Static<typeof OptionValue>;

const schema = Type.Object(
  {
    ...common,
    type: Type.Literal(TYPE, {
      description: "A card drawn by code written for this app, when no other kind fits.",
    }),
    source: Type.String({
      pattern: `^components/${FOLDER}/${FOLDERS}${PART}\\.(?:tsx|ts|jsx|js)$`,
      maxLength: 180,
      description:
        "The code's entry file, such as components/channel-bubbles/index.tsx. Write it with component.code first, in the same edit.",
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
    options: Type.Optional(
      Type.Record(Name, OptionValue, {
        ...strict,
        maxProperties: 24,
        description: "This card's settings, over the defaults the code's options.json gives.",
      }),
    ),
  },
  strict,
);
export type CustomComponent = Static<typeof schema>;

const types: Readonly<Record<CustomComponent["type"], KindFacts>> = {
  custom: { smallest: { w: 2, h: 6 }, usual: { w: 6, h: 16 } },
};

/** The folder of the component's code, such as channel-bubbles. */
const folderOf = ({ source }: Pick<CustomComponent, "source">): string =>
  source.split("/")[1] ?? "";

/** The entry file within that folder, such as index.tsx. */
const entryOf = ({ source }: Pick<CustomComponent, "source">): string =>
  source.split("/").slice(2).join("/");

export const custom = {
  schema,
  types,
  is: (component: { readonly type: string }): component is CustomComponent =>
    component.type === TYPE,
  /** The datasets it reads, the main one first. */
  datasets: ({ dataset, also = [] }: CustomComponent): string[] => [
    ...new Set([...(dataset === undefined ? [] : [dataset]), ...also]),
  ],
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
    { ...described, type: Type.Literal("field"), default: Type.Optional(Field) },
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
