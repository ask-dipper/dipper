// "Add to app" in an answer's menu (concept/chat.md#answers), for editors: it asks which app, or a new
// one, copies the answer's dataset and component into that app's draft, and opens the draft with
// the new component highlighted. It isn't called pinning, which is for apps on the home page.
import { Problem } from "../states/problem.tsx";
import {
  ANSWER,
  boundOf,
  custom,
  isDerived,
  readsDataset,
  type AnswerParts,
  type Component,
} from "@dipper/core/browser";
import { useState, type ReactNode, type SyntheticEvent } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Input } from "../../vendor/shadcn/input.tsx";
import { Popover, PopoverAnchor, PopoverContent } from "../../vendor/shadcn/popover.tsx";
import { Loaded } from "../states/loaded.tsx";
import { useAction, type Action } from "../data/action.ts";
import { useLoad } from "../data/load.ts";
import type { AddTo } from "../api.ts";
import type { AddToApp, EditableApp } from "./answer-tools.ts";
import type { ShownAnswer } from "@dipper/agent/browser";

/** The component as an answer has it, or undefined for one an answer can't be. */
function answerIn(component: Component): AnswerParts["component"] | undefined {
  if (custom.is(component)) {
    return custom.answerOf(component);
  }
  return readsDataset(component) ? boundOf(component).answer : undefined;
}

/** The answer's inputs, dataset, and component, which Add to app copies. */
export function partsOf(answer: ShownAnswer): AnswerParts | undefined {
  const { inputs, datasets, layout } = answer.app;
  const dataset = datasets?.[ANSWER];
  const fill = Array.isArray(layout) ? undefined : layout.fill;
  // An answer's dataset is a Cube dataset: answer.show takes no other kind yet.
  if (dataset === undefined || isDerived(dataset)) {
    return undefined;
  }
  const component = fill === undefined ? undefined : answerIn(fill);
  return component === undefined
    ? undefined
    : { ...(inputs === undefined ? {} : { inputs }), dataset, component };
}

interface PickerProps {
  readonly apps: readonly EditableApp[];
  readonly busy: boolean;
  readonly onPick: (to: AddTo) => void;
}

/** The apps the person may edit, and a title for a new one. */
function Picker({ apps, busy, onPick }: PickerProps): ReactNode {
  const [title, setTitle] = useState("");
  const create = (event: SyntheticEvent): void => {
    event.preventDefault();
    if (title.trim() !== "") {
      onPick({ title: title.trim() });
    }
  };
  return (
    <div className="flex flex-col gap-2 text-label">
      <p className="font-medium">Add to which app?</p>
      {apps.length === 0 ? null : (
        <ul aria-label="Apps" className="-mx-1 flex max-h-56 flex-col overflow-y-auto">
          {apps.map(({ id, title: name }) => (
            <li key={id}>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  onPick({ app: id });
                }}
                className="w-full rounded-control px-2 py-1.5 text-left wrap-anywhere hover:bg-hover focus-visible:bg-hover focus-visible:outline-none disabled:opacity-50"
              >
                {name}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={create} className="flex items-center gap-1.5 border-t pt-2.5">
        <Input
          aria-label="New app's title"
          placeholder="Or a new app's title"
          value={title}
          maxLength={120}
          onChange={(event) => {
            setTitle(event.target.value);
          }}
          className="h-8 text-label"
        />
        <Button type="submit" size="sm" disabled={busy || title.trim() === ""}>
          Create
        </Button>
      </form>
    </div>
  );
}

interface AddToAppProps {
  readonly answer: ShownAnswer;
  readonly tools: AddToApp;
}

/** The apps to pick from, read when the box opens, and the adding. */
interface BoxProps extends AddToAppProps {
  readonly action: Action;
  readonly onDone: () => void;
}

function Box({ answer, tools, action, onDone }: BoxProps): ReactNode {
  const load = useLoad(tools.apps);
  const { busy, problem, run } = action;
  const add = (to: AddTo): void => {
    run(async () => {
      await tools.add(to, answer);
      onDone();
    });
  };
  return (
    <>
      <Loaded load={load}>{(apps) => <Picker apps={apps} busy={busy} onPick={add} />}</Loaded>
      <Problem text={problem} className="mt-2 text-label text-bad" />
    </>
  );
}

interface AddToAppBoxProps extends AddToAppProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** What the box opens beside: the answer's menu button. */
  readonly children: ReactNode;
}

/** The Add to app box, opened from the answer's menu and anchored to its button. */
export function AddToAppBox(props: AddToAppBoxProps): ReactNode {
  const { answer, tools, open, onOpenChange, children } = props;
  const action = useAction({ again: true });
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>
        <span className="inline-flex">{children}</span>
      </PopoverAnchor>
      {open ? (
        <PopoverContent align="end" className="w-72">
          <Box
            answer={answer}
            tools={tools}
            action={action}
            onDone={() => {
              onOpenChange(false);
            }}
          />
        </PopoverContent>
      ) : null}
    </Popover>
  );
}
