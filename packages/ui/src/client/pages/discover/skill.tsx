import type { SkillDetail } from "@dipper/core/browser";
import { Copy, Lock, Users } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { ConfirmRemove } from "../../components/confirm-remove.tsx";
import { useAction } from "../../data/action.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { Link } from "../../navigation/router.tsx";
import { usePageChat } from "../../page-chat.ts";
import { Problem } from "../../states/problem.tsx";
import { useCurrent } from "../../data/current.ts";
import { objectPath } from "../../context/notes-api.ts";
import { Sharing } from "./sharing.tsx";
import { skillApi, selection } from "./skill-api.ts";
import { ReviewMethod, SkillSwitch, Submission } from "./skill-approval.tsx";
import { CopyMethod, SkillForm } from "./skill-form.tsx";

interface Panel {
  id: string;
  close: () => void;
  children: ReactNode;
}
type Props = Omit<Panel, "id"> & { skill: SkillDetail };
function RunMethod({ skill, close }: Omit<Props, "children">) {
  const chat = usePageChat();
  const action = useAction({ again: true });
  if (!skill.canRun) {
    return null;
  }
  if (!chat) {
    return <p className="text-fg-2">Chat isn’t connected in this workspace.</p>;
  }
  return (
    <div className="grid justify-items-start gap-2">
      <Button
        disabled={action.busy}
        data-dipper-launch=""
        onClick={() => {
          action.run(async () => {
            const live = await skillApi.get(skill.id);
            if (!live.canRun) {
              reportWrote();
              return;
            }
            close();
            chat.ask({ text: `/${live.name}` });
          });
        }}
      >
        Run skill
      </Button>
      <Problem text={action.problem} />
    </div>
  );
}

function MethodAccess({ skill }: { skill: SkillDetail }) {
  const Icon = skill.audience === "Only you" ? Lock : Users;
  return (
    <section className="grid gap-2 border-y border-line-faint py-4">
      <h2 className="font-semibold">Who can access it</h2>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Icon className="size-4 shrink-0 text-fg-2" />
          {skill.audience}
        </div>
        <SkillSwitch skill={skill} />
      </div>
      {skill.canSwitch && (
        <p className="text-sm text-fg-2">
          This switch affects everyone with access.
          {skill.pending ? " Switching it off withdraws the request." : ""}
        </p>
      )}
      {skill.sharing && (
        <div>
          <Sharing
            current={skill.sharing}
            target={skill}
            save={skillApi.share}
            workspace={false}
            description="Recipients get the latest method automatically and use their own data access."
          />
        </div>
      )}
    </section>
  );
}
function Method({ skill, close, children }: Props) {
  const [mode, change] = useState<"read" | "copy" | "edit">("read");
  const back = () => {
    change("read");
  };
  if (mode === "copy") {
    return <CopyMethod skill={skill} back={back} />;
  }
  if (mode === "edit") {
    return <SkillForm skill={skill} close={back} />;
  }
  return (
    <>
      <section className="grid min-w-0 gap-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">Method</h2>
          {skill.canEdit && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                change("edit");
              }}
            >
              Edit skill
            </Button>
          )}
        </div>
        <p className="whitespace-pre-wrap">{skill.instructions}</p>
        {skill.inputs.map((input) => (
          <p key={input.name} className="text-fg-2">
            {input.prompt}
            {input.required ? "" : " (optional)"}
          </p>
        ))}
        {skill.hasAccess && <p className="text-fg-2">Runs in chat with your permissions.</p>}
        {skill.sharing && <p className="text-fg-2">Intended audience · {skill.intendedAudience}</p>}
      </section>
      <div className="flex flex-wrap gap-2">
        <RunMethod skill={skill} close={close} />
        {skill.canCopy && (
          <Button
            variant="secondary"
            onClick={() => {
              change("copy");
            }}
          >
            <Copy />
            Copy privately
          </Button>
        )}
      </div>
      <MethodAccess skill={skill} />
      <Controls skill={skill} close={close}>
        {children}
      </Controls>
    </>
  );
}

export function SkillPanel({ id, close, children }: Panel): ReactNode {
  const load = useCurrent(
    useCallback(async (signal: AbortSignal) => skillApi.get(id, signal), [id]),
  );
  if (load.state === "failed") {
    return <Problem text={load.message} />;
  }
  if (load.state === "loading") {
    return <p role="status">Checking skill access…</p>;
  }
  return (
    <Method key={load.value.version} skill={load.value} close={close}>
      {children}
    </Method>
  );
}

function Controls({ skill, close, children }: Props) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ReviewMethod skill={skill} close={close} />
      <Submission skill={skill} />
      {skill.hasAccess && (
        <>
          <Button variant="ghost" size="sm" asChild>
            <Link href={objectPath(skill.id)}>Context and references</Link>
          </Button>
          {children}
        </>
      )}
      {skill.sharing && (
        <ConfirmRemove
          name="this personal skill"
          variant="ghost"
          onConfirm={async () => {
            await skillApi.remove(selection(skill));
            reportWrote();
            close();
          }}
        />
      )}
    </div>
  );
}
