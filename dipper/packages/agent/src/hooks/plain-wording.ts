// Questions for writes whose command name says little to the person asked, such as
// load.history.trim.apply (concept/commands.md, "The in-app agent asks before a write").
import { fieldsOf } from "@dipper/core";
import { always, type Fields, type Worded } from "./approval.ts";

const NOW = "Takes effect straight away.";

/** A field as the question names it. */
const of = (fields: Fields, key: string): string => String(fields.get(key));

/** The cubes a join connects. */
const joined = (input: unknown): [cube: string, to: string] => {
  const fields = fieldsOf(input);
  return [of(fields, "cube"), of(fields, "to")];
};

export const PLAIN_WORDINGS: Readonly<Record<string, Worded>> = {
  "app.component.unshare": always(
    (fields) => `Remove the shared component ${of(fields, "name")}?`,
    `No app can use it any more. ${NOW}`,
  ),
  "function.remove": always(
    (fields) => `Remove the function ${of(fields, "name")}?`,
    `Nobody can run it any more. ${NOW}`,
  ),
  "cube.change": always(
    (fields) => `Change the cube ${of(fields, "cube")}?`,
    `The new settings are under Details. How its metrics are calculated stays the same. ${NOW}`,
  ),
  "cube.join.add": (input) => {
    const [cube, to] = joined(input);
    return {
      question: `Connect the cube ${cube} to ${to}?`,
      effect: `Metrics of ${cube} can then be split by what ${to} holds. ${NOW}`,
    };
  },
  "cube.join.remove": (input) => {
    const [cube, to] = joined(input);
    return {
      question: `Disconnect the cube ${cube} from ${to}?`,
      effect: `Metrics of ${cube} can’t be split by what ${to} holds any more. ${NOW}`,
    };
  },
  "cube.organize": always(
    () => "Change how the list of cubes is grouped?",
    `Everyone sees the new sections. The cubes themselves stay the same. ${NOW}`,
  ),
  "context.publish": always(
    () => "Replace what Dipper knows about the company?",
    `Everyone’s chats read the new text, which is under Details, in place of the old one. ${NOW}`,
    "Dipper commits context.md as you.",
  ),
  "note.publish": always(
    () => "Save this note for everyone?",
    "It keeps your name on it. Anyone who can open what it’s about can read it, and Dipper uses it to answer them.",
  ),
  "discovery.consent.set": (input) => {
    const fields = fieldsOf(input);
    const [remembers, watches] = [fields.get("memory"), fields.get("routineSuggestions")];
    const yours = "Only you see it, and you can turn it off at any time.";
    const memory =
      "Dipper saves small things you say about how you like to work, and uses them next time.";
    const repeated =
      "Dipper looks at what you do here and offers to take over what you keep doing by hand.";
    if (remembers === true && watches === true) {
      return {
        question: "Remember what you prefer, and point out work you repeat?",
        effect: `${memory} ${repeated} ${yours}`,
      };
    }
    return watches === true
      ? { question: "Point out work you repeat?", effect: `${repeated} ${yours}` }
      : { question: "Remember what you prefer?", effect: `${memory} ${yours}` };
  },
  "memory.forget": always(
    (fields) => `Forget what Dipper saved about your ${of(fields, "category")}?`,
    "It’s erased for good, and Dipper won’t save it again unless you ask.",
  ),
  "note.supersede": always(
    () => "Mark this note as replaced?",
    `Everyone who can read the old note sees which note replaced it. Neither note’s words change. Nobody can publish a new version of the old one, and this can’t be undone. ${NOW}`,
  ),
  "note.withdraw": always(
    () => "Withdraw this note?",
    `It leaves current answers and note lists. Its permitted history stays readable with note.history and earlier knownAt times. Nobody can publish a new version of it, and this can’t be undone. ${NOW}`,
  ),
  "skill.switch": always(
    (fields) =>
      `Turn the skill ${of(fields, "id")} ${fields.get("enabled") === true ? "on" : "off"}?`,
    "It changes for everyone with access to it.",
  ),
  "skill.request": always(
    (fields) => `Offer the skill ${of(fields, "id")} to the whole workspace?`,
    "An admin or developer reviews it first. Until then it stays as it is.",
  ),
  "skill.withdraw": always(
    (fields) => `Stop offering the skill ${of(fields, "id")} to the whole workspace?`,
    "Its review ends. You keep the skill.",
  ),
  "theme.series.set": always(
    (fields) =>
      fields.get("slot") === null
        ? `Let ${of(fields, "value")} take any chart color again?`
        : `Give ${of(fields, "value")} a color of its own in charts?`,
    "Everyone’s charts change.",
  ),
  "person.name.set": always(
    (fields) => `Change your name to ${of(fields, "name")}?`,
    "Everyone sees it beside your email.",
  ),
  "home.mirror.refresh": always(
    () => "Refresh the numbers on Home for everyone?",
    "It reads each number again. Nothing else changes.",
  ),
  "schedule.run": always(
    (fields) => `Run Dipper’s own ${of(fields, "pass").replaceAll("_", " ")} check now?`,
    "It does only what is due, without waiting for its usual time.",
  ),
  "stack.migrate": always(
    () => "Update the tables Dipper keeps for itself?",
    "It creates or updates them where they are out of date. Your company’s data stays as it is.",
  ),
  "load.history.trim.apply": always(
    (fields) => `Delete the rows of ${of(fields, "load")} from before ${of(fields, "cutoff")}?`,
    "The older rows are deleted from the warehouse for good. Dipper then builds the reports again.",
  ),
  "load.history.trim.rebuild": always(
    () => "Build the reports again after deleting older rows?",
    "Nothing more is deleted.",
  ),
};
