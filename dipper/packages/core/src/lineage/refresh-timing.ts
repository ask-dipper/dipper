// What a refresh rule follows, what each build includes, and what a late load does, in words.
import type { Regular } from "./refresh-loads.ts";
import type { RefreshRule } from "./refresh-schema.ts";
import { named } from "./refresh-words.ts";

export interface Timing {
  readonly name: string;
  readonly rule: RefreshRule;
  readonly timezone: string;
  /** The loads whose data gets to the model. */
  readonly loads: readonly Regular[];
  readonly words: (load: Regular) => string;
}

const titles = (loads: readonly Regular[]): string => named(loads.map(({ load }) => load.title));

const followedWords = (loads: readonly Regular[], words: Timing["words"], timezone: string) =>
  named(
    loads.map(
      (each) => `${each.load.title} (${words(each)}, ${each.schedule?.timeZone ?? timezone})`,
    ),
  );

/** The loads it reads but doesn't wait for. */
function othersWords(name: string, others: readonly Regular[]): string[] {
  return others.length === 0
    ? []
    : [
        `Each build of ${name} reads the newest data ${titles(others)} ${others.length === 1 ? "has" : "have"} by then. A change that arrives later, such as a refund, shows after the next build.`,
      ];
}

function afterWords({ name, rule, timezone, loads, words }: Timing): string[] {
  const followed = loads.filter(({ load }) => (rule.after ?? []).includes(load.name));
  if (followed.length === 0) {
    return [];
  }
  const which = followedWords(followed, words, timezone);
  const others = loads.filter((each) => !followed.includes(each));
  const [first, period] =
    followed.length === 1
      ? [
          `${name} is built once after each scheduled refresh of ${which} succeeds.`,
          "A refresh counts for the time it was scheduled, even when a retry finishes after midnight.",
        ]
      : [
          `${name} is built once a date, when ${which} have all succeeded for it, in any order.`,
          `A refresh counts for the date it was scheduled on in ${timezone}, even when a retry finishes after midnight.`,
        ];
  return [
    first,
    `${period} Audits, history loads and loads a person starts don't count.`,
    ...othersWords(name, others),
    `While ${titles(followed)} ${followed.length === 1 ? "is" : "are"} late or failing, ${name} keeps the data of its last build, and its freshness stays at that time. Everything that doesn't read it goes on as usual.`,
  ];
}

function atWords({ name, timezone, loads }: Timing): string[] {
  return [
    `${name} is built at that time in ${timezone}, or with the first build after it. It doesn't wait for a load that is late: that data comes with the next build.`,
    "When clocks go forward over that time, it is built right after. When they go back and it comes twice, it is built once, the second time.",
    ...othersWords(name, loads),
  ];
}

export function timingOf(timing: Timing): string[] {
  const { rule, name, loads } = timing;
  if (rule.after !== undefined) {
    return afterWords(timing);
  }
  if (rule.at !== undefined) {
    return atWords(timing);
  }
  return [
    loads.length === 0
      ? `${name} is built after any load it reads.`
      : `${name} is built after any refresh of ${titles(loads)} succeeds, with whatever the others have by then.`,
  ];
}
