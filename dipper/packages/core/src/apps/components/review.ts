// What stops an app's custom components from publishing, read from their files without running them
// (concept/custom-components.md#editing-and-publishing).
import {
  ComponentOptions,
  isDerived,
  OPTIONS_FILE,
  optionProblem,
  type App,
  type ComponentOption,
  type CubeDataset,
  type CustomComponent,
  type OptionValue,
} from "@dipper/contracts";
import { Value } from "typebox/value";
import { describeErrors } from "../../schema/describe.ts";
import { sourceProblems } from "../custom/source.ts";
import { codeOf, customCards, filesIn, ownFolders, type CodeFiles } from "./code.ts";

export type DeclaredOptions = { readonly options: ComponentOptions } | { readonly problem: string };

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
}

/** Why no value suits the option, or why its own default doesn't. */
function ruleProblem(name: string, option: ComponentOption): string | undefined {
  if (option.type === "number" && (option.min ?? -Infinity) > (option.max ?? Infinity)) {
    return `${name}'s min is over its max.`;
  }
  const problem = option.default === undefined ? undefined : optionProblem(option, option.default);
  return problem === undefined ? undefined : `${name}'s default ${problem}.`;
}

/** The options the component's code declares. None without the file. */
export function declaredOptions(files: Readonly<Record<string, string>>): DeclaredOptions {
  const text = files[OPTIONS_FILE];
  if (text === undefined) {
    return { options: {} };
  }
  const value = parsed(text);
  if (value === undefined) {
    return { problem: `${OPTIONS_FILE} isn't valid JSON.` };
  }
  if (!Value.Check(ComponentOptions, value)) {
    return { problem: `${OPTIONS_FILE}: ${describeErrors(ComponentOptions, value)}` };
  }
  const problem = Object.entries(value)
    .map(([name, option]) => ruleProblem(name, option))
    .find((each) => each !== undefined);
  return problem === undefined ? { options: value } : { problem: `${OPTIONS_FILE}: ${problem}` };
}

/** Why the main dataset doesn't have the field. Only a run knows a derived dataset's columns. */
function fieldProblem(app: App, card: CustomComponent, field: string): string | undefined {
  const dataset = card.dataset === undefined ? undefined : app.datasets?.[card.dataset];
  if (dataset === undefined) {
    return "names a field, and the card has no main dataset";
  }
  if (isDerived(dataset)) {
    return undefined;
  }
  return hasField(dataset, field)
    ? undefined
    : `names ${field}, which dataset ${String(card.dataset)} doesn't have`;
}

/** Whether the dataset asks for the field. A date's column is named with its grain. */
function hasField({ measures = [], dimensions = [], timeDimension }: CubeDataset, field: string) {
  const time = timeDimension?.dimension;
  return (
    measures.includes(field) ||
    dimensions.includes(field) ||
    (time !== undefined && (field === time || field.startsWith(`${time}.`)))
  );
}

/** What's wrong with naming this column of the card's main dataset, or undefined when nothing is. */
type FieldCheck = (field: string) => string | undefined;

function settingProblem(
  option: ComponentOption,
  value: OptionValue,
  wrongField: FieldCheck,
): string | undefined {
  const problem = optionProblem(option, value);
  return problem === undefined && option.type === "field" && typeof value === "string"
    ? wrongField(value)
    : problem;
}

/** The columns the code can't draw without that the card doesn't name. */
const unsetFields = (
  { id, options = {} }: Pick<CustomComponent, "id" | "options">,
  declared: ComponentOptions,
): string[] =>
  Object.entries(declared).flatMap(([name, option]) =>
    option.type === "field" &&
    option.required === true &&
    option.default === undefined &&
    !Object.hasOwn(options, name)
      ? [`${id} needs its option ${name}, a column of its main dataset.`]
      : [],
  );

/** What's wrong with the options the code declares or the card sets, in an app. */
export const cardProblems = (
  app: App,
  card: CustomComponent,
  files: Readonly<Record<string, string>>,
): string[] => optionsProblems(card, files, (field) => fieldProblem(app, card, field));

/** The same for a card whose rows are in hand, where `wrongField` checks the columns it names. */
export function optionsProblems(
  card: Pick<CustomComponent, "id" | "options">,
  files: Readonly<Record<string, string>>,
  wrongField: FieldCheck,
): string[] {
  const declared = declaredOptions(files);
  if ("problem" in declared) {
    return [`${card.id}: ${declared.problem}`];
  }
  const set = card.options ?? {};
  const wrong = Object.entries(set).flatMap(([name, value]) => {
    const option = Object.hasOwn(declared.options, name) ? declared.options[name] : undefined;
    const problem = option === undefined ? undefined : settingProblem(option, value, wrongField);
    return problem === undefined ? [] : [`${card.id}'s option ${name} ${problem}.`];
  });
  return [...wrong, ...unsetFields(card, declared.options)];
}

/**
 * The options the card sets that its code no longer declares. The code never receives them, so
 * they don't stop a publish.
 */
export function unusedOptions(
  { id, options = {} }: CustomComponent,
  files: Readonly<Record<string, string>>,
): string[] {
  const declared = declaredOptions(files);
  return "problem" in declared
    ? []
    : Object.keys(options)
        .filter((name) => !Object.hasOwn(declared.options, name))
        .map(
          (name) =>
            `${id}'s option ${name} isn't declared in the code's ${OPTIONS_FILE}, so the code doesn't receive it.`,
        );
}

/** The cards drawn by the app's own code whose entry file isn't there. */
export const cardsWithoutCode = (app: App, files: CodeFiles): CustomComponent[] =>
  customCards(app).flatMap(({ card, folder }) =>
    folder === undefined || Object.hasOwn(files, card.source) ? [] : [card],
  );

export const missingCode = (app: App, files: CodeFiles): string[] =>
  cardsWithoutCode(app, files).map(
    ({ id, source }) => `${id} is drawn by ${source}, which doesn't exist.`,
  );

/** The cards drawn by a shared component that isn't there. */
const missingShared = (app: App, files: CodeFiles): string[] =>
  customCards(app).flatMap((each) =>
    each.shared === undefined || Object.hasOwn(codeOf(files, each), each.entry)
      ? []
      : [
          `${each.card.id} is drawn by ${each.shared}, and there is no such component. See them with app.component.list.`,
        ],
  );

/** What a component's files do that custom code may not. `name` is what to call their folder. */
export const fileProblems = (name: string, files: Readonly<Record<string, string>>): string[] =>
  Object.entries(files)
    .filter(([path]) => /\.(?:tsx|ts|jsx|js)$/u.test(path))
    .flatMap(([path, text]) => sourceProblems(`${name}/${path}`, text, "component"));

/**
 * How many custom components one app holds. Each has a frame of its own: on a four-core machine, 24
 * drew in 3 seconds and 60 took 28, longer than an export waits.
 */
const MAX_CARDS = 24;

/** What's wrong with the app's custom components. `files` has the shared ones' code too. */
export function codeProblems(app: App, files: CodeFiles): string[] {
  const cards = customCards(app);
  return [
    ...(cards.length > MAX_CARDS
      ? [
          `The app has ${String(cards.length)} custom components, and one app holds at most ${String(MAX_CARDS)}. Draw several parts in one component, or split the app.`,
        ]
      : []),
    ...missingCode(app, files),
    ...missingShared(app, files),
    ...cards.flatMap((each) => cardProblems(app, each.card, codeOf(files, each))),
    ...ownFolders(app).flatMap((folder) => fileProblems(folder, filesIn(files, folder))),
  ];
}

const HARD_CODED =
  /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})\b(?![\w-])|\b(?:rgba?|hsla?|oklch)\(\s*\d/iu;

/** What an author may want to change, which never stops a publish. */
export function codeNotes(files: Readonly<Record<string, string>>): string[] {
  const colored = Object.entries(files)
    .filter(([path, text]) => /\.(?:tsx|ts|jsx|js|css)$/u.test(path) && HARD_CODED.test(text))
    .map(([path]) => path);
  return colored.length === 0
    ? []
    : [
        `${colored.join(", ")} ${colored.length === 1 ? "has" : "have"} hard-coded colors, which don't follow dark mode or the theme. Use tokens unless the person asked for these: seriesColor for data, var(--theme-text) and var(--theme-text-2) for words, var(--theme-good) and var(--theme-bad) for changes, var(--theme-border-faint) for lines, and var(--theme-sunken) for fills.`,
      ];
}
