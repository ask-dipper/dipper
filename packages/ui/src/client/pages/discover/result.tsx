import { field } from "../../inputs/fields.tsx";
import type { ChangeStep, Checklist, ResultStep } from "@dipper/core/browser";
import { CheckCircle2, ChevronRight } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { api } from "../../api.ts";
import { Tile } from "../../components/look.tsx";
import { useLoad } from "../../data/load.ts";
import { useAction } from "../../data/action.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { Link } from "../../navigation/router.tsx";
import { Problem } from "../../states/problem.tsx";
import { discoverPath } from "../../navigation/discover.ts";
import { collectionApi } from "./collection-api.ts";
import { ItemIcon } from "./rows.tsx";
import { RequestPlan } from "./request.tsx";

interface ResultProps {
  list: Checklist;
  step: ResultStep;
}
interface Actions {
  disabled: boolean;
  choose: (action: ChangeStep["action"], app?: string) => void;
  check: (evidence: string) => void;
}
function Reuse({ choose, disabled }: Actions) {
  const apps = useLoad(api.listApps);
  if (apps.state === "loading") {
    return <p role="status">Looking for apps…</p>;
  }
  if (apps.state === "failed") {
    return <Problem text={apps.message} />;
  }
  const visible = apps.value.filter((a) => a.draft?.published !== false);
  if (visible.length === 0) {
    return <p>No published apps available.</p>;
  }
  return (
    <div className="grid w-full max-h-60 overflow-auto rounded-control bg-page p-1">
      {visible.map((app) => (
        <button
          key={app.id}
          type="button"
          className="flex items-center gap-2 rounded-control p-2 text-left hover:bg-hover"
          disabled={disabled}
          onClick={() => {
            choose("Reuse", app.id);
          }}
        >
          <Tile look={app} small />
          {app.title}
        </button>
      ))}
    </div>
  );
}
function ConfirmResult({ check, disabled }: Actions) {
  const [evidence, set] = useState("");
  return (
    <form
      className="grid w-full gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        check(evidence.trim());
      }}
    >
      <label className="grid gap-2">
        What did you check?
        <textarea
          className={field}
          value={evidence}
          required
          maxLength={500}
          onChange={(e) => {
            set(e.target.value);
          }}
        />
      </label>
      <p className="text-xs text-fg-2">
        Confirm only after seeing the result work. This counts toward completion.
      </p>
      <Button
        type="submit"
        size="sm"
        className="justify-self-start"
        disabled={disabled || evidence.trim() === ""}
      >
        Confirm result
      </Button>
    </form>
  );
}
function Setup({ step, actions }: { step: ResultStep; actions: Actions }) {
  const [reuse, show] = useState(false);
  return (
    <>
      {step.category === "App templates" && (
        <Button
          size="sm"
          variant="secondary"
          aria-expanded={reuse}
          onClick={() => {
            show(!reuse);
          }}
        >
          Reuse an app
        </Button>
      )}
      <Button
        size="sm"
        variant="ghost"
        disabled={actions.disabled}
        onClick={() => {
          actions.choose("Set up");
        }}
      >
        I’ve set this up
      </Button>
      {reuse && <Reuse {...actions} />}
    </>
  );
}
function ResultActions({ step, actions }: { step: ResultStep; actions: Actions }) {
  const [verify, checking] = useState(false);
  const reset = (
    <Button
      size="sm"
      variant="ghost"
      disabled={actions.disabled}
      onClick={() => {
        actions.choose("Reset");
      }}
    >
      {step.status === "Skipped" ? "Include step" : "Revise choice"}
    </Button>
  );
  switch (step.status) {
    case "Skipped":
    case "Verified":
    case "Unavailable":
      return reset;
    case "Set up":
      return (
        <>
          <Button
            size="sm"
            variant="secondary"
            aria-expanded={verify}
            onClick={() => {
              checking(!verify);
            }}
          >
            Verify result
          </Button>
          {reset}
          {verify && <ConfirmResult {...actions} />}
        </>
      );
    case "Waiting on developer":
      return null;
    case "Needs data":
      return <Requirement step={step} />;
    case "Not set up":
      return <Setup step={step} actions={actions} />;
  }
}
function Choices({ step, list }: ResultProps) {
  const action = useAction({ again: true });
  const key = { id: list.id, version: list.version, step: step.item };
  const actions: Actions = {
    disabled: action.busy,
    choose: (choice, app) => {
      action.run(async () => {
        await collectionApi.change({
          ...key,
          action: choice,
          ...(app === undefined ? {} : { app }),
        });
        reportWrote();
      });
    },
    check: (evidence) => {
      action.run(async () => {
        await collectionApi.verify({ ...key, evidence });
        reportWrote();
      });
    },
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ResultActions step={step} actions={actions} />
      {step.optional && step.status !== "Skipped" && step.status !== "Verified" && (
        <Button
          size="sm"
          variant="ghost"
          disabled={actions.disabled}
          onClick={() => {
            actions.choose("Skip");
          }}
        >
          Skip optional step
        </Button>
      )}
      <Problem text={action.problem} />
    </div>
  );
}

export function Result({ step, list }: ResultProps): ReactNode {
  return (
    <li className="flex min-w-0 items-start gap-3 border-t border-border py-4">
      <div className="mt-0.5">
        {step.status === "Verified" ? (
          <CheckCircle2 className="size-4 text-good" />
        ) : (
          <ItemIcon category={step.category} />
        )}
      </div>
      <div className="grid min-w-0 flex-1 gap-2">
        {step.available ? (
          <Link
            href={discoverPath(step.item)}
            className="flex flex-wrap items-center gap-2 font-semibold hover:underline"
          >
            {step.title}
            <span className="text-xs font-normal text-fg-2">{step.category}</span>
            <ChevronRight className="size-4" />
          </Link>
        ) : (
          <strong>Unavailable item</strong>
        )}
        <p>
          {step.result}
          {step.optional && <span className="text-xs text-fg-2"> · Optional</span>}
        </p>
        <p className="text-xs text-fg-2">
          {step.requirements.length > 0 && <>Needs {step.requirements.join(", ")} · </>}
          {step.permission}
        </p>
        <StepStatus step={step} />
        {list.started && <Choices step={step} list={list} key={list.version} />}
      </div>
    </li>
  );
}

function Requirement({ step }: { step: ResultStep }) {
  return step.dependency !== undefined ? (
    <details className="basis-full">
      <summary className="cursor-pointer text-info">Request developer help</summary>
      <div className="mt-3 grid gap-2 rounded-control bg-page p-3">
        <p>{step.dependency}</p>
        <RequestPlan dependency={step.dependency} />
      </div>
    </details>
  ) : null;
}
function StepStatus({ step }: { step: ResultStep }) {
  return (
    <>
      <div className="flex flex-wrap gap-2 text-xs font-medium">
        {step.status !== step.request?.status && (
          <span className={step.status === "Verified" ? "text-good" : "text-fg-2"}>
            {step.status}
          </span>
        )}
        {step.reused && (
          <Link className="text-info hover:underline" href={step.reused.path}>
            Reusing {step.reused.title}
          </Link>
        )}
        {step.request ? (
          <Link className="text-info hover:underline" href={discoverPath(step.request.id, true)}>
            {step.dependency} · {step.request.status}
          </Link>
        ) : (
          step.dependency !== undefined && <span>Developer required · {step.dependency}</span>
        )}
      </div>
      {step.request?.evidence !== undefined && (
        <p className="text-xs text-fg-2">{step.request.evidence}</p>
      )}
      {step.check && <p className="text-xs text-fg-2">{step.check.evidence}</p>}
    </>
  );
}
