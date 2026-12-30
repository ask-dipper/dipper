// Where someone is in the steps to a tool's key (concept/connectors.md#the-key): the data they
// want, the steps that takes, the key they entered, and what the test of it found.
import { displayedHosts, readField, type KeyChecked, type KeyForm } from "@dipper/core/browser";
import { useState } from "react";
import type { Api } from "../../api.ts";
import type { KeyEntryField } from "../../components/key-entry.tsx";
import { useKeyValues, type KeyValue } from "../../components/key-values.ts";
import { errorMessage } from "../../data/load.ts";

type Guide = NonNullable<KeyForm["setup"]>;
type Choice = Guide["choices"][number];
export type GuideStep = Guide["steps"][number];
export type KeyCheck = NonNullable<KeyChecked["checks"]>[number];
export type ConnectApi = Pick<Api, "checkSourceKey" | "setSourceKey">;

/** A form whose tool has steps to its key. */
export interface GuidedForm extends KeyForm {
  readonly setup: Guide;
}

/** The first and last step, which every tool has. The rest are the guide's own. */
export const DATA = "data";
export const CONNECT = "connect";

type Test =
  | { readonly state: "idle" | "saving" | "testing" }
  | { readonly state: "failed"; readonly message: string }
  | { readonly state: "done"; readonly checks: readonly KeyCheck[] };

export interface Setup {
  readonly form: GuidedForm;
  readonly picked: ReadonlySet<string>;
  readonly choices: readonly Choice[];
  readonly pick: (id: string, on: boolean) => void;
  /** The guide's steps for what is picked. */
  readonly steps: readonly GuideStep[];
  /** What a step has the person paste. */
  readonly copies: (step: string) => readonly string[];
  /** Which set of fields is used: the guide's own, or one for a key they have already. */
  readonly way: number;
  readonly setWay: (way: number) => void;
  readonly fields: readonly KeyEntryField[];
  readonly entries: Readonly<Record<string, KeyValue>>;
  readonly change: (name: string, value: string | File) => void;
  readonly hosts: readonly string[];
  /** Whether nothing is typed and a saved key can be tested as it is. */
  readonly usesSaved: boolean;
  readonly ready: boolean;
  readonly test: Test;
  readonly connected: boolean;
  readonly runTest: () => Promise<void>;
}

/** How many times the test is waited for, a minute each. */
const WAITS = 4;

async function checked(api: ConnectApi, source: string, choices: readonly string[]) {
  let run: string | undefined;
  for (let turn = 0; turn < WAITS; turn += 1) {
    const answer = await api.checkSourceKey(source, choices, run);
    if (answer.checks !== undefined) {
      return answer.checks;
    }
    run = answer.run.id;
  }
  throw new Error("still waiting");
}

/** The entered key, and the values to save. */
function useKey(form: GuidedForm, way: number, savedHere: boolean) {
  const { entries, values, change, blocked } = useKeyValues();
  const { ways } = form.setup;
  const names = (ways[way] ?? ways[0])?.fields ?? [];
  const read = Object.fromEntries(
    names.map((name) => [name, readField(form.setup, name, values[name] ?? "")]),
  );
  const empty = names.every((name) => read[name] === "");
  const usesSaved = empty && (savedHere || form.key.set);
  const fields = form.fields
    .filter(({ name }) => names.includes(name))
    // The form calls a field optional when only one way needs it. Here the way is chosen.
    .map((field) => ({ ...field, required: !usesSaved }));
  const fits = fields.every(
    ({ name, pattern = "" }) =>
      read[name] !== "" && new RegExp(`^(?:${pattern || ".+"})$`, "su").test(read[name] ?? ""),
  );
  return {
    fields,
    entries,
    change,
    values: read,
    usesSaved,
    ready: usesSaved || (fits && !blocked),
  };
}

export function useSetup(api: ConnectApi, form: GuidedForm): Setup {
  const { setup: guide, source } = form;
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [way, setWay] = useState(0);
  const [test, setTest] = useState<Test>({ state: "idle" });
  // Whether a key was saved here, and whether it is the one in the fields.
  const [saved, setSaved] = useState<"none" | "older" | "these">("none");
  const key = useKey(form, way, saved !== "none");
  const choices = guide.choices.filter(({ id }) => picked.has(id));
  const hosts = displayedHosts(form, key.values);
  const again = (): void => {
    setTest({ state: "idle" });
  };
  const edited = (): void => {
    setSaved((now) => (now === "these" ? "older" : now));
    again();
  };
  const runTest = async (): Promise<void> => {
    try {
      if (!key.usesSaved && saved !== "these") {
        setTest({ state: "saving" });
        await api.setSourceKey(source, key.values, { file: form.file, hosts });
        setSaved("these");
      }
      setTest({ state: "testing" });
      setTest({ state: "done", checks: await checked(api, source, [...picked]) });
    } catch (error) {
      setTest({ state: "failed", message: errorMessage(error) });
    }
  };
  return {
    ...{ form, picked, choices, way, hosts, test, runTest },
    ...{ fields: key.fields, entries: key.entries, usesSaved: key.usesSaved },
    pick: (id, on) => {
      setPicked((now) => new Set(on ? [...now, id] : [...now].filter((each) => each !== id)));
      again();
    },
    // Someone with a key already has nothing to build in the tool.
    steps:
      way === 0
        ? guide.steps.filter(
            (step) => step.choices.length === 0 || step.choices.some((id) => picked.has(id)),
          )
        : [],
    copies: (step) => [...new Set(choices.flatMap((choice) => choice.copies[step] ?? []))],
    setWay: (next) => {
      setWay(next);
      edited();
    },
    change: (name, value) => {
      key.change(name, value);
      edited();
    },
    ready: key.ready && picked.size > 0,
    connected: test.state === "done" && test.checks.every(({ state }) => state === "passed"),
  };
}
