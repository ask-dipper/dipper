// Under a picked model in Lineage's Refresh view: what makes it due for a build, and a preview of
// another rule. A load's own schedule is set on Data health, never here.
import { pathOf, type LineageNode, type RefreshChoices } from "@dipper/core/browser";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../../../vendor/shadcn/button.tsx";
import type { Api } from "../../../api.ts";
import { StatusChip } from "../../../components/status-chip.tsx";
import type { Clock } from "../../../data/clock.ts";
import { settle, useLoad, type Load } from "../../../data/load.ts";
import { Link } from "../../../navigation/router.tsx";
import { formOf, missingIn, RefreshForm, ruleOf, type RuleForm } from "./refresh-form.tsx";
import { RefreshResult } from "./refresh-result.tsx";

/** How the view reads and tries out rules, for developers. */
export type RulesApi = Pick<Api, "getRefreshRule" | "previewRefreshRule">;

type Preview = Awaited<ReturnType<RulesApi["previewRefreshRule"]>>;

interface RuleProps {
  readonly node: LineageNode;
  readonly api: RulesApi;
  readonly clock: Clock | undefined;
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

function Trial({
  choices,
  close,
  ...rule
}: RuleProps & { readonly choices: RefreshChoices; readonly close: () => void }): ReactNode {
  const { form, change, ask, preview, reset } = useTrial(rule, choices);
  const missing = missingIn(form);
  const formRef = useRef<HTMLFormElement>(null);
  // The button that opened the form is gone, so the keyboard goes on from its first choice.
  useEffect(() => {
    formRef.current?.querySelector<HTMLElement>("input:checked")?.focus();
  }, []);
  return (
    <div className="grid gap-x-8 gap-y-4 xl:grid-cols-[minmax(280px,360px)_1fr]">
      <form
        ref={formRef}
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (missing === undefined) {
            void ask();
          }
        }}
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
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              reset();
              close();
            }}
          >
            Cancel
          </Button>
          {missing === undefined ? null : <span className="text-caption text-fg-3">{missing}</span>}
        </div>
      </form>
      <div aria-live="polite" className="min-w-0">
        {preview?.state === "failed" ? (
          <p className="text-caption text-bad">{preview.message}</p>
        ) : null}
        {preview?.state === "loaded" ? (
          <RefreshResult preview={preview.value} clock={rule.clock} />
        ) : null}
      </div>
    </div>
  );
}

function RuleNow({
  choices,
  ...rule
}: RuleProps & { readonly choices: RefreshChoices }): ReactNode {
  const [open, setOpen] = useState(false);
  const closedRef = useRef(false);
  const { words, problem, activation, rule: now } = choices;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-label font-semibold">What makes it due</h3>
        {activation.available ? null : (
          <StatusChip tone="bg-info-bg text-foreground">Preview only</StatusChip>
        )}
      </div>
      <p className="text-caption text-fg-2">
        {words}.
        {now.maxAgeHours === undefined
          ? ""
          : ` Its data may be at most ${String(now.maxAgeHours)} hours old.`}
        {activation.reason === undefined ? "" : ` ${activation.reason}`}
      </p>
      {problem === undefined ? null : <p className="text-caption text-fg-2">{problem}</p>}
      {open ? (
        <Trial
          {...rule}
          choices={choices}
          close={() => {
            closedRef.current = true;
            setOpen(false);
          }}
        />
      ) : null}
      {open || problem !== undefined ? null : (
        <Button
          ref={(button) => {
            if (closedRef.current) {
              closedRef.current = false;
              button?.focus();
            }
          }}
          type="button"
          size="sm"
          variant="outline"
          className="self-start"
          onClick={() => {
            setOpen(true);
          }}
        >
          Try another rule
        </Button>
      )}
    </>
  );
}

function ModelRule(props: RuleProps): ReactNode {
  const { node, api } = props;
  const load = useLoad(useCallback(async () => api.getRefreshRule(node.id), [api, node.id]));
  if (load.state === "failed" && load.code === "forbidden") {
    return null;
  }
  return (
    <section
      aria-label="What makes it due"
      className="flex basis-full flex-col gap-2.5 border-t border-line-faint px-1 pt-3"
    >
      {load.state === "loaded" ? <RuleNow {...props} choices={load.value} /> : null}
      {load.state === "loading" ? (
        <p className="text-caption text-fg-2">Reading what makes it due…</p>
      ) : null}
      {load.state === "failed" ? <p className="text-caption text-bad">{load.message}</p> : null}
    </section>
  );
}

/** What starts the picked item: a load's own schedule, or a model's rule. */
export function RefreshRulePart(props: RuleProps): ReactNode {
  const { node } = props;
  if (node.layer === "raw") {
    return (
      <p className="basis-full border-t border-line-faint px-1 pt-3 text-caption text-fg-2">
        This is the load’s own schedule. Every table and model that reads it shares it. Change it on{" "}
        <Link href={pathOf({ page: "data-health" })} className="underline">
          Data health
        </Link>
        .
      </p>
    );
  }
  return node.id.startsWith("model:") ? <ModelRule key={node.id} {...props} /> : null;
}
