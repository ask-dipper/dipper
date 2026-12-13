import { field } from "../../inputs/fields.tsx";
import {
  type Audience,
  audienceText,
  onlyMe,
  privateAudience,
  type ShareItem,
  type Versioned,
} from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useAction } from "../../data/action.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { Problem } from "../../states/problem.tsx";
interface Props {
  target: Versioned;
  current: Audience;
  description: string;
  save: (input: ShareItem) => Promise<unknown>;
  workspace?: boolean;
  notes?: boolean;
}
function names(input: string) {
  return [
    ...new Set(
      input
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}
function Recipients({
  initial,
  workspace,
  review,
}: {
  initial: Audience;
  workspace: boolean;
  review: (a: Audience) => void;
}) {
  const [everyone, check] = useState(initial.workspace);
  const [people, type] = useState(initial.people.join(", "));
  const [groups, set] = useState(initial.groups.join(", "));
  return (
    <div className="grid min-w-0 gap-3">
      {workspace && (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={everyone}
            onChange={(e) => {
              check(e.target.checked);
            }}
          />
          Everyone in this workspace
        </label>
      )}
      {!everyone && (
        <>
          <Names people={people} groups={groups} type={type} set={set} />
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          onClick={() => {
            review(
              everyone
                ? { ...onlyMe(), workspace: true }
                : { workspace: false, people: names(people), groups: names(groups) },
            );
          }}
        >
          Review sharing
        </Button>
        {!privateAudience(initial) && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              review(onlyMe());
            }}
          >
            Make private
          </Button>
        )}
      </div>
    </div>
  );
}

export function Sharing({
  target,
  current,
  description,
  save,
  workspace = true,
  notes = true,
}: Props): ReactNode {
  const [edit, show] = useState(false);
  const [audience, review] = useState<Audience>();
  const action = useAction({ again: true });
  if (!edit) {
    return <ShareButton current={current} show={show} />;
  }
  const close = () => {
    show(false);
    review(undefined);
  };
  return (
    <section className="grid w-full min-w-0 gap-3 rounded-control border p-4 text-sm">
      <h3 className="font-semibold">Who can use this</h3>
      <p className="text-fg-2">
        {description} {notes && "Shared notes follow this item. Personal notes stay private."} This
        grants no data access.
      </p>
      {audience === undefined ? (
        <Recipients initial={current} workspace={workspace} review={review} />
      ) : (
        <>
          <p>
            New audience · <strong>{audienceText(audience)}</strong>
          </p>
          <Button
            disabled={action.busy}
            onClick={() => {
              action.run(async () => {
                await save({ id: target.id, version: target.version, audience });
                reportWrote();
                close();
              });
            }}
          >
            {privateAudience(audience) ? "Confirm private" : "Confirm sharing"}
          </Button>
        </>
      )}
      <Button size="sm" variant="ghost" disabled={action.busy} onClick={close}>
        Cancel
      </Button>
      <Problem text={action.problem} />
    </section>
  );
}

function Names({
  people,
  groups,
  type,
  set,
}: {
  people: string;
  groups: string;
  type: (s: string) => void;
  set: (s: string) => void;
}) {
  return (
    <>
      {" "}
      <label>
        People
        <input
          className={field}
          placeholder="Email addresses, separated by commas"
          value={people}
          onChange={(e) => {
            type(e.target.value);
          }}
        />
      </label>
      <label>
        Groups
        <input
          className={field}
          placeholder="Group names, separated by commas"
          value={groups}
          onChange={(e) => {
            set(e.target.value);
          }}
        />
      </label>
    </>
  );
}

function ShareButton({ current, show }: { current: Audience; show: (value: boolean) => void }) {
  return (
    <Button
      size="sm"
      variant="secondary"
      onClick={() => {
        show(true);
      }}
    >
      {privateAudience(current) ? "Share" : "Manage sharing"}
    </Button>
  );
}
