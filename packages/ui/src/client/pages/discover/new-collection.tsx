import { field, Choice } from "../../inputs/fields.tsx";
import type { CreateCollection, Listing } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useAction } from "../../data/action.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { navigate } from "../../navigation/router.tsx";
import { usePageChat } from "../../page-chat.ts";
import { Problem } from "../../states/problem.tsx";
import { discoverPath } from "../../navigation/discover.ts";
import { collectionApi } from "./collection-api.ts";

type Step = CreateCollection["steps"][number];
interface InputProps {
  entry: Step;
  update: (next: Step) => void;
  items: Listing[];
}
function StepFields({ entry, update, items }: InputProps) {
  return (
    <>
      <label className="grid gap-2">
        Discover item
        <Choice
          label="Discover item"
          value={entry.item}
          placeholder="Choose an item"
          options={items.map((item) => ({
            value: item.id,
            label: `${item.title} · ${item.category}`,
          }))}
          onChange={(item) => {
            update({ ...entry, item });
          }}
        />
      </label>
      <label>
        How to check the result
        <input
          className={field}
          maxLength={500}
          value={entry.result}
          required
          onChange={(e) => {
            update({ ...entry, result: e.target.value });
          }}
        />
      </label>
      <label>
        Missing source or model (optional)
        <input
          className={field}
          maxLength={160}
          value={entry.dependency ?? ""}
          onChange={(e) => {
            const { dependency, ...rest } = entry;
            update(e.target.value === "" ? rest : { ...rest, dependency: e.target.value });
          }}
        />
      </label>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={entry.optional}
          onChange={(e) => {
            update({ ...entry, optional: e.target.checked });
          }}
        />
        Optional result
      </label>
    </>
  );
}
const blank: Step = { item: "", result: "", optional: false };

export function NewCollection({
  items,
  close,
}: {
  items: Listing[];
  close: () => void;
}): ReactNode {
  const sources = items.filter(
    (i) =>
      i.libraryOnly !== true &&
      i.status !== "Coming soon" &&
      !["Apps", "Requests", "Collections", "Context templates"].includes(i.category),
  );
  const [title, name] = useState("");
  const [description, describe] = useState("");
  const [steps, set] = useState([blank]);
  const action = useAction();
  const chat = usePageChat();
  const input = { title, description, steps };
  return (
    <form
      className="grid min-w-0 gap-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        action.run(async () => {
          const template = await collectionApi.create(input);
          reportWrote();
          close();
          navigate(discoverPath(template.id, true));
        });
      }}
    >
      <PlanTitle {...{ title, name, description, describe }} />
      <PlanItems {...{ steps, set, sources }} />
      <Problem text={action.problem} />
      <div className="flex flex-wrap justify-end gap-2">
        {chat && (
          <Button
            type="button"
            variant="ghost"
            data-dipper-launch=""
            onClick={() => {
              close();
              chat.ask({
                text: `Help me create a private collection. Let's review the results, requirements and how to verify them before saving. My draft is ${JSON.stringify(input)}`,
              });
            }}
          >
            Draft with Dipper
          </Button>
        )}
        <Button disabled={action.busy || steps.some((step) => step.item === "")} type="submit">
          Create privately
        </Button>
      </div>
    </form>
  );
}

function PlanTitle({
  title,
  name,
  description,
  describe,
}: {
  title: string;
  description: string;
  name: (title: string) => void;
  describe: (text: string) => void;
}) {
  return (
    <>
      <label>
        Collection title
        <input
          required
          maxLength={120}
          value={title}
          className={field}
          onChange={(e) => {
            name(e.target.value);
          }}
        />
      </label>
      <label>
        What you’ll set up
        <textarea
          className={field}
          value={description}
          required
          maxLength={500}
          onChange={(e) => {
            describe(e.target.value);
          }}
        />
      </label>
    </>
  );
}
function PlanItems({
  steps,
  set,
  sources,
}: {
  steps: Step[];
  set: (steps: Step[]) => void;
  sources: Listing[];
}) {
  return (
    <>
      {steps.map((entry, index) => (
        <fieldset className="grid min-w-0 gap-3 border-t border-border pt-3" key={index}>
          <legend className="pr-2 font-medium">Result {index + 1}</legend>
          <StepFields
            items={sources}
            entry={entry}
            update={(next) => {
              set(steps.map((item, i) => (i === index ? next : item)));
            }}
          />
          {steps.length > 1 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="justify-self-start"
              onClick={() => {
                set(steps.filter((_, i) => i !== index));
              }}
            >
              Remove result
            </Button>
          )}
        </fieldset>
      ))}
      <Button
        type="button"
        variant="secondary"
        disabled={steps.length >= 20}
        onClick={() => {
          set([...steps, blank]);
        }}
      >
        Add result
      </Button>
    </>
  );
}
