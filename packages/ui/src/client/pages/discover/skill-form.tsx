import { field } from "../../inputs/fields.tsx";
import type { CreateSkill, SkillDetail } from "@dipper/core/browser";
import { MessageCircle } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useAction } from "../../data/action.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { navigate } from "../../navigation/router.tsx";
import { usePageChat } from "../../page-chat.ts";
import { Problem } from "../../states/problem.tsx";
import { discoverPath } from "../../navigation/discover.ts";
import { skillApi, selection } from "./skill-api.ts";

interface Props {
  close: () => void;
  skill?: SkillDetail | undefined;
}
interface Draft {
  draft: CreateSkill;
}
function Details({
  label,
  method,
}: {
  label: string;
  method: Pick<CreateSkill, "title" | "description" | "instructions">;
}) {
  return (
    <section className="grid min-w-0 gap-2 rounded-control bg-sunken p-4 text-sm wrap-anywhere">
      <h3 className="text-fg-2">{label}</h3>
      <strong>{method.title}</strong>
      <p>{method.description}</p>
      <p className="whitespace-pre-wrap">{method.instructions}</p>
    </section>
  );
}
function Review({ draft, skill, close, back }: Props & Draft & { back: () => void }) {
  const action = useAction();
  const { title, description, instructions } = draft;
  return (
    <div className="grid min-w-0 gap-4 text-sm">
      {skill && <Details label="Current method" method={skill} />}
      <Details label={skill ? "Proposed method" : "Private skill"} method={draft} />
      <p>
        {skill
          ? `Updates the live version for ${skill.audience}. Independent copies stay as they are.`
          : `Intended audience · ${draft.intendedAudience}. This starts private.`}
      </p>
      {skill?.pending === true && <p>Editing withdraws the current approval request.</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={back} disabled={action.busy}>
          Back to editing
        </Button>
        <Button
          disabled={action.busy}
          onClick={() => {
            action.run(async () => {
              const saved = skill
                ? await skillApi.edit({
                    ...selection(skill),
                    title,
                    description,
                    instructions,
                    confirm: true,
                  })
                : await skillApi.create(draft);
              reportWrote();
              close();
              if (!skill) {
                navigate(discoverPath(saved.id, true));
              }
            });
          }}
        >
          {skill ? "Apply changes" : "Save privately"}
        </Button>
      </div>
      <Problem text={action.problem} />
    </div>
  );
}

function DraftActions({ draft, skill, close, review }: Draft & Props & { review: () => void }) {
  const chat = usePageChat();
  const incomplete = Object.values(draft).some((s) => s.trim() === "");
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {skill ? (
        <Button variant="ghost" onClick={close}>
          Cancel edit
        </Button>
      ) : (
        chat && (
          <Button
            variant="secondary"
            data-dipper-launch=""
            onClick={() => {
              close();
              chat.ask({
                text: `Help me write a personal skill in Discover. ${draft.title}\n${draft.description}\n${draft.instructions}\nIntended audience · ${draft.intendedAudience}. Review the method with me. Keep it private.`,
              });
            }}
          >
            <MessageCircle />
            Draft with Dipper
          </Button>
        )
      )}
      <Button disabled={incomplete} onClick={review}>
        {skill ? "Review changes" : "Review skill"}
      </Button>
    </div>
  );
}

export function SkillForm({ skill, close }: Props): ReactNode {
  const [review, show] = useState(false);
  const [draft, set] = useState<CreateSkill>(() =>
    skill === undefined
      ? { title: "", description: "", instructions: "", intendedAudience: "Only me" }
      : {
          title: skill.title,
          description: skill.description,
          instructions: skill.instructions,
          intendedAudience: skill.intendedAudience ?? "Only me",
        },
  );
  if (review) {
    return (
      <Review
        draft={draft}
        skill={skill}
        close={close}
        back={() => {
          show(false);
        }}
      />
    );
  }
  return (
    <div className="grid min-w-0 gap-4 text-sm">
      <MethodFields draft={draft} set={set} />{" "}
      {!skill && (
        <label>
          Intended audience
          <input
            className={field}
            maxLength={300}
            value={draft.intendedAudience}
            onChange={(e) => {
              set({ ...draft, intendedAudience: e.target.value });
            }}
          />
        </label>
      )}
      <DraftActions
        draft={draft}
        close={close}
        skill={skill}
        review={() => {
          show(true);
        }}
      />
    </div>
  );
}
export function CopyMethod({ skill, back }: { skill: SkillDetail; back: () => void }): ReactNode {
  const [title, set] = useState(`Copy of ${skill.title}`.slice(0, 120));
  const action = useAction();
  return (
    <section className="grid min-w-0 gap-4 text-sm">
      <h2 className="font-semibold">Copy privately</h2>
      <label>
        Skill name
        <input
          className={field}
          maxLength={120}
          value={title}
          onChange={(e) => {
            set(e.target.value);
          }}
        />
      </label>
      <p className="whitespace-pre-wrap">{skill.instructions}</p>
      <p className="text-fg-2">
        Only you can see the copy. It starts with the same method and questions. Files, access,
        notes, verification and future edits stay with the original.
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button disabled={action.busy} variant="ghost" onClick={back}>
          Cancel
        </Button>
        <Button
          disabled={action.busy || !title.trim()}
          onClick={() => {
            action.run(async () => {
              const saved = await skillApi.copy({ ...selection(skill), title });
              reportWrote();
              navigate(discoverPath(saved.id, true));
            });
          }}
        >
          Save private copy
        </Button>
      </div>
      <Problem text={action.problem} />
    </section>
  );
}

function MethodFields({ draft, set }: Draft & { set: (value: CreateSkill) => void }) {
  return (
    <>
      {" "}
      <label>
        Skill name
        <input
          className={field}
          maxLength={120}
          value={draft.title}
          onChange={(e) => {
            set({ ...draft, title: e.target.value });
          }}
        />
      </label>
      <label>
        When to use it
        <input
          className={field}
          maxLength={1024}
          value={draft.description}
          onChange={(e) => {
            set({ ...draft, description: e.target.value });
          }}
        />
      </label>
      <label>
        Method
        <textarea
          className={field}
          maxLength={40000}
          rows={6}
          placeholder="What steps should Dipper follow?"
          value={draft.instructions}
          onChange={(e) => {
            set({ ...draft, instructions: e.target.value });
          }}
        />
      </label>
    </>
  );
}
