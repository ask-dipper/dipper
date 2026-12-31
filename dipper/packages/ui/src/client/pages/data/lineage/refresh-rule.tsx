// Under a picked model in Lineage's Refresh view: what makes it due for a build, where it stands, and
// the way to another rule. A load's own schedule is set on Data health, never here.
import { pathOf, type RefreshApplied, type RefreshChoices } from "@dipper/core/browser";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { Button } from "../../../../vendor/shadcn/button.tsx";
import { Standing } from "../../../components/refresh-standing.tsx";
import { StatusChip } from "../../../components/status-chip.tsx";
import type { Clock } from "../../../data/clock.ts";
import { useLoad } from "../../../data/load.ts";
import { Link } from "../../../navigation/router.tsx";
import { savedWords } from "./refresh-save.tsx";
import { Trial, type RuleProps } from "./refresh-trial.tsx";

/** The rule as it is now, and where the model stands with it. */
function Now({
  choices: { words, problem, activation, rule, standing },
  clock,
}: {
  readonly choices: RefreshChoices;
  readonly clock: Clock | undefined;
}): ReactNode {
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
        {rule.maxAgeHours === undefined
          ? ""
          : ` Its data may be at most ${String(rule.maxAgeHours)} hours old.`}
        {activation.reason === undefined ? "" : ` ${activation.reason}`}
      </p>
      {problem === undefined ? null : <p className="text-caption text-fg-2">{problem}</p>}
      {standing === undefined ? null : <Standing standing={standing} clock={clock} />}
    </>
  );
}

function RuleNow({
  choices,
  saved,
  done,
  ...rule
}: RuleProps & {
  readonly choices: RefreshChoices;
  readonly saved: (applied: RefreshApplied) => void;
  /** What was saved here last. */
  readonly done: RefreshApplied | undefined;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const closedRef = useRef(false);
  const { problem, activation } = choices;
  const close = () => {
    closedRef.current = true;
    setOpen(false);
  };
  return (
    <>
      <Now choices={choices} clock={rule.clock} />
      <p role="status" className="text-caption text-good empty:hidden">
        {done === undefined ? "" : savedWords(done)}
      </p>
      {open ? (
        <Trial
          {...rule}
          choices={choices}
          close={close}
          saved={(applied) => {
            close();
            saved(applied);
          }}
        />
      ) : null}
      {open || (problem !== undefined && Object.keys(choices.rule).length === 0) ? null : (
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
          {activation.available ? "Change what makes it due" : "Try another rule"}
        </Button>
      )}
    </>
  );
}

function ModelRule(props: RuleProps): ReactNode {
  const { node, api, onSaved } = props;
  const [done, setDone] = useState<{ readonly applied: RefreshApplied; readonly count: number }>();
  const read = useCallback(async () => api.getRefreshRule(node.id), [api, node.id]);
  const load = useLoad(read, { again: done?.count ?? 0 });
  if (load.state === "failed" && load.code === "forbidden") {
    return null;
  }
  return (
    <section
      aria-label="What makes it due"
      className="flex basis-full flex-col gap-2.5 border-t border-line-faint px-1 pt-3"
    >
      {load.state === "loaded" ? (
        <RuleNow
          {...props}
          choices={load.value}
          done={done?.applied}
          saved={(applied) => {
            setDone((before) => ({ applied, count: (before?.count ?? 0) + 1 }));
            onSaved?.();
          }}
        />
      ) : null}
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
