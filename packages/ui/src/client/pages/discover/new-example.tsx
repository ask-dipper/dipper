import type { DraftExample, ExampleCondition, CatalogueField } from "@dipper/core/browser";
import { MessageCircle } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useAction } from "../../data/action.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { useLoad } from "../../data/load.ts";
import { navigate } from "../../navigation/router.tsx";
import { usePageChat } from "../../page-chat.ts";
import { Problem } from "../../states/problem.tsx";
import { field } from "../context/controls.tsx";
import { discoverPath } from "./catalogue-api.ts";
import { exampleApi } from "./example-api.ts";
import { catalogueFields } from "./question-api.ts";
import { RequiredData } from "./required-data.tsx";

type Category = DraftExample["category"];
interface Props {
  category: Category;
  close: () => void;
}
export function NewExample({ category, close }: Props): ReactNode {
  const chat = usePageChat();
  const [manual, choose] = useState(false);
  const [intent, describe] = useState("");
  const [audience, change] = useState("Only me");
  const alert = category === "Alerts";
  const noun = alert ? "alert" : "routine";
  if (manual || !chat) {
    return <Manual {...{ category, close, audience, change, intent }} />;
  }
  return (
    <div className="grid gap-4 text-sm">
      <label>
        {alert ? "When should the alert send?" : "What should the routine do?"}
        <textarea
          className={field}
          rows={4}
          placeholder={
            alert
              ? "Warn me if daily orders fall below target."
              : "Summarise last week’s orders on Monday morning."
          }
          value={intent}
          maxLength={3000}
          onChange={(e) => {
            describe(e.target.value);
          }}
        />
      </label>
      <Audience value={audience} change={change} />
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="ghost"
          onClick={() => {
            choose(true);
          }}
        >
          Write it here
        </Button>
        <Button
          onClick={() => {
            close();
            chat.ask({
              text: `Help me draft a private ${noun} example in Discover. ${intent.trim()}\nIntended audience · ${audience || "Only me"}. Check the required data and review a sample message and the suggested schedule with me. Save only an example. Don’t activate anything.`,
            });
          }}
        >
          <MessageCircle />
          Draft with Dipper
        </Button>
      </div>
    </div>
  );
}
function Audience({ value, change }: { value: string; change: (text: string) => void }) {
  return (
    <label>
      Intended audience
      <input
        className={field}
        maxLength={300}
        value={value}
        onChange={(e) => {
          change(e.target.value);
        }}
      />
    </label>
  );
}
interface ManualProps extends Props {
  audience: string;
  change: (value: string) => void;
  intent: string;
}
function Manual({ category, close, audience, change, intent }: ManualProps) {
  const [title, name] = useState("");
  const [sample, show] = useState("");
  const [schedule, time] = useState("0 9 * * 1");
  const [prompt, describe] = useState(intent);
  const [requires, need] = useState<string[]>([]);
  const [condition, update] = useState<ExampleCondition>({
    measure: "",
    comparison: "below",
    threshold: 100,
  });
  const action = useAction();
  const settings = { title, sample, schedule, intendedAudience: audience };
  const draft: DraftExample =
    category === "Alerts"
      ? { category, ...settings, condition }
      : { category, ...settings, prompt, requires };
  const task = category === "Alerts" ? condition.measure : prompt;
  const complete = [title, sample, audience, task].every((s) => s.trim().length > 0);
  return (
    <div className="grid min-w-0 gap-3 text-sm">
      <label>
        Example name
        <input
          className={field}
          maxLength={120}
          value={title}
          onChange={(e) => {
            name(e.target.value);
          }}
        />
      </label>
      {category === "Alerts" ? (
        <ConditionFields value={condition} update={update} />
      ) : (
        <Task prompt={prompt} describe={describe} requires={requires} need={need} />
      )}
      <Sample sample={sample} schedule={schedule} time={time} show={show} />{" "}
      <Audience value={audience} change={change} />
      <Button
        disabled={!complete || action.busy}
        onClick={() => {
          action.run(async () => {
            const saved = await exampleApi.create(draft);
            reportWrote();
            close();
            navigate(discoverPath(saved.id, true));
          });
        }}
      >
        Save private example
      </Button>
      <Problem text={action.problem} />
    </div>
  );
}

function options(fields: CatalogueField[]) {
  return fields.map((f) => (
    <option key={f.name} value={f.name}>
      {f.title} · {f.name}
    </option>
  ));
}
function ConditionFields({
  value,
  update,
}: {
  value: ExampleCondition;
  update: (v: ExampleCondition) => void;
}) {
  const members = useLoad(catalogueFields);
  if (members.state === "loading") {
    return <p>Checking available metrics…</p>;
  }
  if (members.state === "failed") {
    return <Problem text={members.message} />;
  }
  return (
    <>
      <label>
        Metric
        <select
          className={field}
          value={value.measure}
          onChange={(e) => {
            update({ ...value, measure: e.target.value });
          }}
        >
          <option value="">Choose a metric</option>
          {options(members.value.filter((f) => f.kind === "Metric"))}
        </select>
      </label>
      <Threshold value={value} update={update} />{" "}
      <label>
        Time period
        <select
          className={field}
          value={value.period?.dimension ?? ""}
          onChange={(e) => {
            const { period, ...rest } = value;
            const dimension = e.target.value;
            update(
              dimension === "" ? rest : { ...rest, period: { dimension, days: period?.days ?? 1 } },
            );
          }}
        >
          <option value="">All time</option>
          {members.value
            .filter((f) => f.time === true)
            .map((f) => (
              <option key={f.name} value={f.name}>
                Yesterday · {f.name}
              </option>
            ))}
        </select>
      </label>
    </>
  );
}

interface SampleProps {
  sample: string;
  schedule: string;
  time: (s: string) => void;
  show: (s: string) => void;
}
function Sample({ sample, schedule, time, show }: SampleProps) {
  return (
    <>
      {" "}
      <label>
        Suggested schedule
        <select
          className={field}
          value={schedule}
          onChange={(e) => {
            time(e.target.value);
          }}
        >
          <option value="0 9 * * 1">Mondays at 9 am</option>
          <option value="0 9 * * *">Daily at 9 am</option>
          <option value="0 9 * * 1-5">Weekdays at 9 am</option>
        </select>
      </label>
      <label>
        Sample message
        <textarea
          className={field}
          placeholder="Use invented numbers only."
          maxLength={1000}
          value={sample}
          onChange={(e) => {
            show(e.target.value);
          }}
        />
      </label>
    </>
  );
}

interface TaskProps {
  prompt: string;
  describe: (s: string) => void;
  requires: string[];
  need: (v: string[]) => void;
}
function Task({ prompt, describe, requires, need }: TaskProps) {
  return (
    <>
      <label>
        What to do
        <textarea
          className={field}
          maxLength={4000}
          rows={3}
          value={prompt}
          onChange={(e) => {
            describe(e.target.value);
          }}
        />
      </label>
      <RequiredData selected={requires} onChange={need} />
    </>
  );
}

function Threshold({
  value,
  update,
}: {
  value: ExampleCondition;
  update: (v: ExampleCondition) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <label>
        Condition
        <select
          className={field}
          value={value.comparison}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "below" || v === "above" || v === "reaches") {
              update({ ...value, comparison: v });
            }
          }}
        >
          <option value="below">Falls below</option>
          <option value="above">Goes above</option>
          <option value="reaches">Reaches</option>
        </select>
      </label>
      <label>
        Threshold
        <input
          className={field}
          type="number"
          value={value.threshold}
          step="any"
          onChange={(e) => {
            update({ ...value, threshold: Number(e.target.value) });
          }}
        />
      </label>
    </div>
  );
}
