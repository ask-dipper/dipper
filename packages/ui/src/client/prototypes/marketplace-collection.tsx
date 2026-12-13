// Storybook only. Finishing setup is not the same as verifying the result.
import { ArrowRight, Check, ChevronRight, Clock } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Tile } from "../components/look.tsx";
import { SAMPLE_APPS } from "../../../stories/sample.ts";
import { Button } from "../../vendor/shadcn/button.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { Icon, muted, toggle, type Listing } from "./marketplace-browse.tsx";
import { entry, missing, type Entry } from "./marketplace-catalog.ts";
import { progress, type Demo, type Plan } from "./marketplace-ownership.ts";
import { useDemoChat } from "./marketplace-chat.ts";

function needsDeveloper(part: Entry, demo: Demo) {
  return part.kind === "Data models" && demo.models?.includes(part.id) !== true;
}
function evidence(part: Entry, demo: Demo, plan: Plan): string | undefined {
  const id = part.id;
  if (demo.off.includes(id)) {
    return undefined;
  }
  if (part.kind === "Skills") {
    return "Enabled at Acme";
  }
  if (part.kind === "Data models") {
    return needsDeveloper(part, demo)
      ? undefined
      : `Developer setup confirmed · ${demo.choices[id] ?? "Available"}`;
  }
  const app = plan.reused[id];
  if (app !== undefined) {
    return `Using ${app}`;
  }
  const draft = demo.drafts?.[id];
  if (draft) {
    return `Private draft · ${draft.title}`;
  }
  return demo.choices[id];
}
export function checklistText(item: Entry, demo: Demo): string {
  const { plan, summary } = progress(item, demo);
  const lines = item.steps?.map(([id, criterion]) => {
    const part = entry(id);
    if (plan.skipped.includes(id)) {
      return `- Skipped: ${part.title}`;
    }
    const state = plan.requests.includes(id) ? "Waiting on developer" : evidence(part, demo, plan);
    return `- [${demo.done.includes(id) ? "x" : " "}] ${criterion}${state === undefined ? "" : ` (${state})`}`;
  });
  return [
    `# ${item.title}`,
    "",
    item.example,
    "",
    "## Definition of done",
    summary,
    "",
    ...(lines ?? []),
  ].join("\n");
}
export function CollectionAction({ item, demo, open, update, role }: Listing): ReactNode {
  const { started, plan, complete, included } = progress(item, demo);
  if (!started) {
    return (
      <Button
        onClick={() => {
          update({ plans: { ...demo.plans, [item.id]: plan } });
        }}
      >
        Start collection
        <ArrowRight />
      </Button>
    );
  }
  if (complete) {
    return (
      <p className="flex items-center gap-2 font-medium text-good">
        <Check className="size-4" />
        Collection complete
      </p>
    );
  }
  const next = included.find(
    ([id]) =>
      !demo.done.includes(id) &&
      !needsDeveloper(entry(id), demo) &&
      evidence(entry(id), demo, plan) === undefined,
  );
  if (!next) {
    return (
      <span className="text-sm text-fg-2">
        {plan.requests.length && role !== "Developer"
          ? "Waiting on developer"
          : "Review the checklist"}
      </span>
    );
  }
  const part = entry(next[0]);
  return (
    <Button
      className="h-auto max-w-full whitespace-normal"
      onClick={() => {
        open(part);
      }}
    >
      Continue with {part.title}
      <ArrowRight />
    </Button>
  );
}
interface StepProps extends Listing {
  part: Entry;
  plan: Plan;
  save: (patch: Partial<Plan>, extra?: Partial<Demo>) => void;
}
function Dependency({ part, role, demo, plan, save }: StepProps) {
  const [review, show] = useState(false);
  const [setting, choose] = useState(demo.choices[part.id] ?? part.ask?.[1]);
  const developer = role === "Developer";
  const pending = plan.requests.includes(part.id);
  const needs = missing(part, demo);
  const requests = toggle(plan.requests, part.id);
  const task = needs.length
    ? `Connect Klaviyo for ${needs.join(", ")} and set up ${part.title}.`
    : `Check the source definitions and set up ${part.title}.`;
  if (pending && !developer) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-warning">
          <Clock className="size-4" />
          Waiting on developer
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            save({ requests });
          }}
        >
          Cancel request
        </Button>
      </div>
    );
  }
  if (!review) {
    return (
      <Button
        variant="secondary"
        size="sm"
        onClick={() => {
          show(true);
        }}
      >
        {developer ? (pending ? "Review request" : "Review setup") : "Request developer help"}
      </Button>
    );
  }
  return (
    <section className="space-y-2 bg-background p-3 rounded-control">
      <h4 className="font-semibold">{developer ? "Developer review" : "To Acme’s developers"}</h4>
      <p>{task}</p>
      {developer && part.ask && (
        <fieldset className="space-y-1">
          <legend className="mb-1 font-medium">{part.ask[0]}</legend>
          {part.ask.slice(1).map((option) => (
            <label key={option} className="flex items-center gap-2">
              <input
                type="radio"
                name={part.id}
                checked={option === setting}
                onChange={() => {
                  choose(option);
                }}
              />
              {option}
            </label>
          ))}
        </fieldset>
      )}
      <p className={muted}>
        {developer
          ? "Simulate a successful setup. You’ll still need to verify the result."
          : "This adds a request to Library → For review. No message will be sent."}
      </p>
      <Button
        size="sm"
        onClick={() => {
          if (developer) {
            save(
              { requests: plan.requests.filter((id) => id !== part.id) },
              {
                choices:
                  setting === undefined ? demo.choices : { ...demo.choices, [part.id]: setting },
                models: [...(demo.models ?? []), part.id],
                enabled: [...(demo.enabled ?? []), ...needs],
              },
            );
          } else {
            save({ requests });
          }
          show(false);
        }}
      >
        {developer ? "Confirm demo setup" : "Send demo request"}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          show(false);
        }}
      >
        Cancel
      </Button>
    </section>
  );
}
function ExistingApp({ part, plan, save }: StepProps) {
  const [picking, pick] = useState(false);
  if (picking) {
    return (
      <div className="grid gap-1">
        <p className={muted}>Which app already covers this result? Nothing in Apps will change.</p>
        {SAMPLE_APPS.map((app) => (
          <button
            type="button"
            className="flex items-center gap-3 rounded-chip px-2 py-1.5 text-left font-medium hover:bg-hover"
            aria-label={`Use ${app.title}`}
            key={app.id}
            onClick={() => {
              save({ reused: { ...plan.reused, [part.id]: app.title } });
              pick(false);
            }}
          >
            <Tile look={app} small />
            <span>{app.title}</span>
          </button>
        ))}
        <Button
          size="sm"
          variant="ghost"
          className="justify-self-start"
          onClick={() => {
            pick(false);
          }}
        >
          Cancel
        </Button>
      </div>
    );
  }
  const linked = plan.reused[part.id] !== undefined;
  return (
    <Button
      size="sm"
      variant="secondary"
      onClick={() => {
        if (!linked) {
          pick(true);
          return;
        }
        const { [part.id]: removed, ...reused } = plan.reused;
        save({ reused });
      }}
    >
      {linked ? "Unlink app" : "Use existing app"}
    </Button>
  );
}
function Step(props: StepProps & { criterion: string; started: boolean; last: boolean }) {
  const { part, plan, save, criterion, started, last, demo, open } = props;
  const id = part.id;
  const checked = demo.done.includes(id);
  const skipped = plan.skipped.includes(id);
  const proof = evidence(part, demo, plan);
  const developer = needsDeveloper(part, demo);
  const needs = missing(part, demo);
  const pending = plan.requests.includes(id);
  return (
    <li className="flex items-start gap-3 border-t border-border py-4">
      {started && !skipped ? (
        <input
          type="checkbox"
          className="mt-1 size-4 shrink-0"
          aria-label={`Verify ${part.title}`}
          disabled={!checked && proof === undefined}
          checked={checked}
          onChange={() => {
            save({}, { done: toggle(demo.done, id) });
          }}
        />
      ) : (
        <span className="mt-1">
          <Icon kind={part.kind} />
        </span>
      )}
      <div className="min-w-0 flex-1 space-y-2">
        <button
          type="button"
          className="flex items-center gap-x-2 text-left hover:text-info"
          onClick={() => {
            open(part);
          }}
        >
          <span>
            <strong className="font-semibold">{part.title}</strong>{" "}
            <span className="inline-block text-xs text-fg-2">{part.kind}</span>
          </span>
          <ChevronRight className="size-4 shrink-0" />
        </button>
        {!skipped && (
          <>
            <p className="leading-5">{criterion}</p>
            <p
              className={cn(
                "text-xs leading-5",
                checked ? "text-good" : developer ? "text-warning" : "text-fg-2",
              )}
            >
              {checked ? "Verified · " : ""}
              {developer
                ? `Developer required${needs.length ? ` · Needs ${needs.join(", ")}` : ""}`
                : (proof ?? (demo.off.includes(id) ? "Paused or off" : "Not set up"))}
            </p>
            {started && !checked && developer && <Dependency {...props} />}
            {started && !checked && part.kind === "App templates" && <ExistingApp {...props} />}
          </>
        )}
        {skipped && <p className={muted}>Not included in your setup.</p>}
      </div>
      {started && !checked && !pending && (skipped || !last) && (
        <Button
          size="sm"
          className="text-xs text-fg-2"
          variant="ghost"
          aria-label={`${skipped ? "Include" : "Skip"} ${part.title}`}
          onClick={() => {
            save({ skipped: toggle(plan.skipped, id) });
          }}
        >
          {skipped ? "Include" : "Skip"}
        </Button>
      )}
    </li>
  );
}
export function Checklist(props: Listing): ReactNode {
  const { item, demo, update } = props;
  const { started, complete, plan, summary, included } = progress(item, demo);
  const start = useDemoChat();
  function save(patch: Partial<Plan>, extra?: Partial<Demo>) {
    update({ ...extra, plans: { ...demo.plans, [item.id]: { ...plan, ...patch } } });
  }
  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">Definition of done</h3>
        {started && <span className="text-fg-2">{summary}</span>}
      </div>
      <p className={cn(muted, "mt-1 mb-3")}>
        {!started
          ? "Starting saves a checklist in Library. Nothing runs until you set it up."
          : complete
            ? "Find this checklist under Library → Completed. Uncheck a result to reopen it."
            : "Verify each result after setup. Skip anything you don’t need. You can resume in Library → In progress."}
      </p>
      <ul>
        {item.steps?.map(([id, criterion]) => (
          <Step
            key={id}
            {...props}
            part={entry(id)}
            plan={plan}
            save={save}
            criterion={criterion}
            started={started}
            last={included.length === 1}
          />
        ))}
      </ul>
      {started && !complete && (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            const remaining = included.filter(([id]) => !demo.done.includes(id));
            const next = remaining.find(([id]) => !needsDeveloper(entry(id), demo)) ?? remaining[0];
            if (!next) {
              return;
            }
            const part = entry(next[0]);
            const instruction = needsDeveloper(part, demo)
              ? "Review the developer request on your checklist."
              : evidence(part, demo, plan) !== undefined
                ? "Check the result before marking it verified."
                : "Open this step in the checklist to start setup.";
            start({
              title: item.title,
              prompt: `Resume “${item.title}” from definition-of-done.md. What’s next?`,
              reply: `**${summary}**\n\nNext: **${part.title}**. ${instruction}\n\n${next[1]}${plan.requests.length ? `\n\nWaiting on a developer: ${plan.requests.map((id) => entry(id).title).join(", ")}` : ""}`,
            });
          }}
        >
          Ask Dipper what’s next
        </Button>
      )}
    </section>
  );
}
