// What each step of a tool's setup shows: the data to choose, what to do in the tool, and the key
// with its test (connect.tsx).
import { readField } from "@dipper/core/browser";
import { CheckIcon, CircleXIcon, CopyIcon, ExternalLinkIcon, LoaderCircleIcon } from "lucide-react";
import { Fragment, useId, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Checkbox } from "../../../vendor/shadcn/checkbox.tsx";
import { useCopy } from "../../components/copy.ts";
import { FieldInput } from "../../components/key-entry.tsx";
import { Problem } from "../../states/problem.tsx";
import type { GuideStep, KeyCheck, Setup } from "./setup.ts";

export function DataChoices({ setup }: { readonly setup: Setup }): ReactNode {
  const id = useId();
  return (
    <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {setup.form.setup.choices.map((choice) => (
        <div key={choice.id} className="flex items-start gap-2.5">
          <Checkbox
            id={`${id}-${choice.id}`}
            className="mt-0.5"
            checked={setup.picked.has(choice.id)}
            onCheckedChange={(on) => {
              setup.pick(choice.id, on === true);
            }}
          />
          <label htmlFor={`${id}-${choice.id}`} className="min-w-0">
            <span className="block text-body font-medium">{choice.label}</span>
            <span className="block text-caption text-pretty text-fg-2">{choice.about}</span>
          </label>
        </div>
      ))}
    </div>
  );
}

const COPY_WORDS = { idle: "Copy", copied: "Copied", failed: "Couldn’t copy" } as const;

/** Values to paste into the tool, as one line. */
function ToCopy({ values }: { readonly values: readonly string[] }): ReactNode {
  const { state, run } = useCopy();
  return (
    <span className="mt-2 flex min-w-0 items-start gap-3 rounded-chip bg-sunken p-3">
      <code className="min-w-0 flex-1 font-mono text-caption wrap-anywhere text-foreground">
        {values.join(", ")}
      </code>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => {
          run(values.join(","));
        }}
      >
        {state === "copied" ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
        <span aria-live="polite">{COPY_WORDS[state]}</span>
      </Button>
    </span>
  );
}

/** One line of a step: ** marks what to click, spelled as the tool spells it. */
function Line({ text, copies }: { readonly text: string; readonly copies: readonly string[] }) {
  const words = text.replace("{copy}", "").trim().split("**");
  return (
    <li className="pl-1">
      {words.map((part, index) =>
        index % 2 === 1 ? (
          <strong key={index} className="font-semibold text-foreground">
            {part}
          </strong>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
      {text.includes("{copy}") ? <ToCopy values={copies} /> : null}
    </li>
  );
}

export function InTheTool({
  setup,
  step,
}: {
  readonly setup: Setup;
  readonly step: GuideStep;
}): ReactNode {
  const { link } = setup.form.setup;
  return (
    <div className="flex min-w-0 flex-col items-start gap-4">
      {step.about === "" ? null : <p className="text-body text-pretty text-fg-2">{step.about}</p>}
      <Button asChild size="sm" variant="outline">
        <a href={link.url} target="_blank" rel="noreferrer">
          {link.label}
          <ExternalLinkIcon aria-hidden />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      </Button>
      <ol className="flex w-full list-decimal flex-col gap-2.5 pl-5 text-body text-pretty text-fg-2 marker:text-fg-3 marker:tabular-nums">
        {step.lines.map((line) => (
          <Line key={line} text={line} copies={setup.copies(step.id)} />
        ))}
      </ol>
    </div>
  );
}

/** What a pasted address was read as, when that isn't what was typed. */
function ReadAs({ setup, name }: { readonly setup: Setup; readonly name: string }): ReactNode {
  const typed = setup.entries[name]?.text.trim() ?? "";
  const read = readField(setup.form.setup, name, typed);
  return typed === "" || read === typed ? null : (
    <p role="status" className="text-caption wrap-anywhere text-fg-2">
      Saves as {read}
    </p>
  );
}

export function Credentials({ setup }: { readonly setup: Setup }): ReactNode {
  const { form, fields, entries, test, way, hosts } = setup;
  const others = form.setup.ways
    .map(({ label }, at) => ({ label, at }))
    .filter(({ at }) => at !== way);
  return (
    <fieldset
      disabled={test.state === "saving" || test.state === "testing"}
      className="flex min-w-0 flex-col gap-4"
    >
      {setup.usesSaved ? (
        <p className="text-body text-pretty text-fg-2">
          A key is saved. Test it as it is, or enter a new one to replace it.
        </p>
      ) : null}
      {fields.map((field) => (
        <div key={field.name} className="flex flex-col gap-1.5">
          <FieldInput
            field={field}
            entry={entries[field.name]}
            onChange={(value) => {
              setup.change(field.name, value);
            }}
          />
          {field.secret ? null : <ReadAs setup={setup} name={field.name} />}
        </div>
      ))}
      {others.map(({ label, at }) => (
        <button
          key={label}
          type="button"
          className="self-start text-left text-caption text-fg-2 underline underline-offset-4 hover:text-foreground"
          onClick={() => {
            setup.setWay(at);
          }}
        >
          Use {label} instead
        </button>
      ))}
      <p className="text-caption text-pretty wrap-anywhere text-fg-2">
        It goes only to {hosts.join(", ")}. Dipper encrypts the key and keeps it out of chat.
      </p>
    </fieldset>
  );
}

interface TestedProps {
  readonly setup: Setup;
  readonly goTo: (step: string) => void;
}

/** What the test found, with the way to the step that fixes it. */
export function Tested({ setup, goTo }: TestedProps): ReactNode {
  const { test } = setup;
  return (
    <div role="status" className="empty:hidden">
      {test.state === "failed" ? <Problem text={test.message} /> : null}
      {test.state === "testing" ? (
        <p className="flex items-center gap-2 text-label text-fg-2">
          <LoaderCircleIcon aria-hidden className="size-4 motion-safe:animate-spin" />
          Testing the connection. This can take a minute.
        </p>
      ) : null}
      {test.state === "done" ? (
        <ul className="flex flex-col gap-2.5">
          {test.checks.map((check) => (
            <CheckRow
              key={check.label}
              check={check}
              step={setup.steps.find(({ id }) => id === check.step)}
              goTo={goTo}
            />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

interface CheckRowProps {
  readonly check: KeyCheck;
  readonly step: GuideStep | undefined;
  readonly goTo: (step: string) => void;
}

function CheckRow({ check, step, goTo }: CheckRowProps): ReactNode {
  const passed = check.state === "passed";
  return (
    <li className="flex items-start gap-2.5 text-body">
      {passed ? (
        <CheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-good" />
      ) : (
        <CircleXIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
      )}
      <div className="flex min-w-0 flex-col items-start gap-1">
        <span className="wrap-anywhere">
          <span className="sr-only">{passed ? "Passed: " : "Failed: "}</span>
          {check.label}
        </span>
        {check.fix === "" ? null : (
          <span className="text-label text-pretty text-fg-2">{check.fix}</span>
        )}
        {step === undefined ? null : (
          <button
            type="button"
            className="text-label font-medium underline underline-offset-4"
            onClick={() => {
              goTo(step.id);
            }}
          >
            Go to “{step.title}”
          </button>
        )}
      </div>
    </li>
  );
}
