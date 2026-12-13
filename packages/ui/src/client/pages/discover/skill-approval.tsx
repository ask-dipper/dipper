import type { SkillDetail } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useAction } from "../../data/action.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { Problem } from "../../states/problem.tsx";
import { skillApi, selection } from "./skill-api.ts";

export function SkillSwitch({ skill }: { skill: SkillDetail }): ReactNode {
  const action = useAction({ again: true });
  const on = skill.enabled;
  if (!skill.canSwitch) {
    return <span className="text-fg-2">{on ? "On" : "Off"}</span>;
  }
  return (
    <div className="grid justify-items-end">
      <button
        role="switch"
        type="button"
        disabled={action.busy}
        aria-label={`${skill.title} · ${skill.audience}`}
        aria-checked={on}
        className="inline-flex shrink-0 items-center gap-2 rounded-control py-1 text-sm"
        onClick={() => {
          action.run(async () => {
            await skillApi.toggle({ ...selection(skill), enabled: !on });
            reportWrote();
          });
        }}
      >
        <span
          className={`flex h-5 w-9 items-center rounded-full p-0.5 ${on ? "justify-end bg-info" : "bg-fg-3"}`}
        >
          <span className="size-4 rounded-full bg-card" />
        </span>
        {on ? "On" : "Off"}
      </button>
      <Problem text={action.problem} />
    </div>
  );
}

export function Submission({ skill }: { skill: SkillDetail }): ReactNode {
  const [review, ask] = useState(false);
  const action = useAction();
  if (!skill.sharing || !skill.enabled) {
    return null;
  }
  if (!skill.pending && !review) {
    return (
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          ask(true);
        }}
      >
        Request workspace approval
      </Button>
    );
  }
  return (
    <section className="grid w-full gap-3 rounded-control bg-sunken p-4">
      <h3 className="font-semibold">
        {skill.pending ? "Awaiting workspace approval" : "Share the method for review?"}
      </h3>
      <p>
        Workspace admins and developers can review this method in Library. Approval moves it from
        Mine to Workspace, where they manage it. Everyone can then run it and read its shared notes.
        Personal notes stay private.
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        {!skill.pending && (
          <Button
            size="sm"
            variant="ghost"
            disabled={action.busy}
            onClick={() => {
              ask(false);
            }}
          >
            Cancel
          </Button>
        )}
        <Button
          size="sm"
          disabled={action.busy}
          onClick={() => {
            action.run(async () => {
              const save = skill.pending ? skillApi.withdraw : skillApi.request;
              await save(selection(skill));
              reportWrote();
            });
          }}
        >
          {skill.pending ? "Withdraw request" : "Submit for review"}
        </Button>
      </div>
      <Problem text={action.problem} />
    </section>
  );
}

export function ReviewMethod({
  skill,
  close,
}: {
  skill: SkillDetail;
  close: () => void;
}): ReactNode {
  const [review, show] = useState(false);
  if (!skill.canReview) {
    return null;
  }
  if (!review) {
    return (
      <Button
        onClick={() => {
          show(true);
        }}
      >
        Review for workspace
      </Button>
    );
  }
  return <Decision skill={skill} close={close} show={show} />;
}
interface DecisionProps {
  skill: SkillDetail;
  close: () => void;
  show: (value: boolean) => void;
}
function Decision({ skill, close, show }: DecisionProps) {
  const action = useAction();
  const decide = (decision: "Approve" | "Decline") => {
    action.run(async () => {
      await skillApi.review({ ...selection(skill), decision });
      reportWrote();
      if (decision === "Decline") {
        close();
      }
    });
  };
  return (
    <section className="grid w-full gap-3 rounded-control border p-4">
      <h3 className="font-semibold">Make this a workspace skill?</h3>
      <p>
        Submitted by {skill.author}. Everyone in the workspace will get this method and its shared
        notes. Admins and developers will manage it. Copies and personal notes won’t change.
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          disabled={action.busy}
          size="sm"
          variant="ghost"
          onClick={() => {
            show(false);
          }}
        >
          Cancel
        </Button>
        <Button
          disabled={action.busy}
          size="sm"
          variant="secondary"
          onClick={() => {
            decide("Decline");
          }}
        >
          Decline
        </Button>
        <Button
          disabled={action.busy}
          size="sm"
          onClick={() => {
            decide("Approve");
          }}
        >
          Approve for workspace
        </Button>
      </div>
      <Problem text={action.problem} />
    </section>
  );
}
