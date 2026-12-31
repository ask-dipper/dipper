// Trying out another refresh rule: the form, what it would change, and saving exactly that.
import type { LineageNode, RefreshApplied, RefreshChoices } from "@dipper/core/browser";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../../../vendor/shadcn/button.tsx";
import type { Api } from "../../../api.ts";
import type { Clock } from "../../../data/clock.ts";
import { settle, type Load } from "../../../data/load.ts";
import { formOf, missingIn, RefreshForm, ruleOf, type RuleForm } from "./refresh-form.tsx";
import { RefreshResult } from "./refresh-result.tsx";
import { SaveRule } from "./refresh-save.tsx";

/** How the view reads and tries out rules, for developers. */
export type RulesApi = Pick<Api, "getRefreshRule" | "previewRefreshRule" | "applyRefreshRule">;

type Preview = Awaited<ReturnType<RulesApi["previewRefreshRule"]>>;

export interface RuleProps {
  readonly node: LineageNode;
  readonly api: RulesApi;
  readonly clock: Clock | undefined;
  /** Told once a rule is saved, so what shows the old one can read again. */
  readonly onSaved?: (() => void) | undefined;
}

/** The preview of the form as it stood when asked. Any change to the form takes it away. */
function useTrial({ node, api }: RuleProps, choices: RefreshChoices) {
  const [form, setForm] = useState<RuleForm>(() => formOf(choices.rule));
  const [asked, setAsked] = useState<{ readonly form: RuleForm; readonly load: Load<Preview> }>();
  const change = (next: RuleForm) => {
    setForm(next);
    setAsked(undefined);
  };
  const ask = async () => {
    setAsked({ form, load: { state: "loading" } });
    const load = await settle(api.previewRefreshRule(node.id, ruleOf(form)));
    // An answer to a form that has changed since says nothing of the one on screen.
    setAsked((now) => (now?.form === form ? { form, load } : now));
  };
  return {
    form,
    change,
    ask,
    preview: asked?.load,
    reset: () => {
      change(formOf(choices.rule));
    },
  };
}

function TrialForm({
  choices,
  trial: { form, change, ask, preview },
  isSaving,
  cancel,
}: {
  readonly choices: RefreshChoices;
  readonly trial: ReturnType<typeof useTrial>;
  /** What is being saved is what the form says, so it can't change until that ends. */
  readonly isSaving: boolean;
  readonly cancel: () => void;
}): ReactNode {
  const missing = missingIn(form);
  const formRef = useRef<HTMLFormElement>(null);
  // The button that opened the form is gone, so the keyboard goes on from its first choice.
  useEffect(() => {
    formRef.current?.querySelector<HTMLElement>("input:checked")?.focus();
  }, []);
  return (
    <form
      ref={formRef}
      onSubmit={(event) => {
        event.preventDefault();
        if (missing === undefined) {
          void ask();
        }
      }}
    >
      <fieldset
        aria-label="Another rule"
        disabled={isSaving}
        className="flex min-w-0 flex-col gap-4"
      >
        <RefreshForm choices={choices} form={form} change={change} />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="submit"
            size="sm"
            disabled={missing !== undefined || preview?.state === "loading"}
          >
            {preview?.state === "loading" ? "Working it out…" : "See what would change"}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={cancel}>
            Cancel
          </Button>
          {missing === undefined ? null : <span className="text-caption text-fg-3">{missing}</span>}
        </div>
      </fieldset>
    </form>
  );
}

function Answer({
  load,
  clock,
  isHeld,
  save,
  saved,
}: {
  readonly load: Load<Preview>;
  readonly clock: Clock | undefined;
  readonly isHeld: boolean;
  readonly save: (version: string) => Promise<RefreshApplied>;
  readonly saved: (applied: RefreshApplied) => void;
}): ReactNode {
  if (load.state === "loading") {
    return null;
  }
  if (load.state === "failed") {
    return <p className="text-caption text-bad">{load.message}</p>;
  }
  const { value: preview } = load;
  return (
    <>
      <RefreshResult preview={preview} clock={clock} />
      <SaveRule
        key={preview.version}
        preview={preview}
        isHeld={isHeld}
        save={async () => save(preview.version)}
        saved={saved}
      />
    </>
  );
}

/** Another rule, asked for on the left, and what it would change on the right. */
export function Trial({
  choices,
  close,
  saved,
  ...rule
}: RuleProps & {
  readonly choices: RefreshChoices;
  readonly close: () => void;
  readonly saved: (applied: RefreshApplied) => void;
}): ReactNode {
  const trial = useTrial(rule, choices);
  const { form, preview } = trial;
  const [isSaving, setIsSaving] = useState(false);
  const save = async (version: string) => {
    setIsSaving(true);
    try {
      return await rule.api.applyRefreshRule(rule.node.id, ruleOf(form), version);
    } finally {
      setIsSaving(false);
    }
  };
  return (
    <div className="grid gap-x-8 gap-y-4 xl:grid-cols-[minmax(280px,360px)_1fr]">
      <TrialForm
        choices={choices}
        trial={trial}
        isSaving={isSaving}
        cancel={() => {
          trial.reset();
          close();
        }}
      />
      <div aria-live="polite" className="min-w-0">
        {preview === undefined ? null : (
          <Answer
            load={preview}
            clock={rule.clock}
            isHeld={choices.standing?.state !== "not_held"}
            save={save}
            saved={saved}
          />
        )}
      </div>
    </div>
  );
}
