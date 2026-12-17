import { field } from "../../inputs/fields.tsx";
import { privateAudience, type DraftQuestion, type QuestionView } from "@dipper/core/browser";
import { MessageCircle } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useAction } from "../../data/action.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { navigate } from "../../navigation/router.tsx";
import { usePageChat } from "../../page-chat.ts";
import { Problem } from "../../states/problem.tsx";
import { discoverPath } from "../../navigation/discover.ts";
import { questionApi } from "./question-api.ts";
import { RequiredData } from "./required-data.tsx";

interface Props {
  close: () => void;
  question?: QuestionView;
}
function Review({
  draft,
  question,
  close,
  back,
}: { draft: DraftQuestion; back: () => void } & Props) {
  const action = useAction();
  const shared = question?.sharing !== undefined && !privateAudience(question.sharing);
  return (
    <div className="grid min-w-0 gap-3 text-sm wrap-anywhere">
      <h3 className="font-semibold">Review question</h3>
      <p className="whitespace-pre-wrap">{draft.text}</p>
      <p>Required data · {draft.requires.join(", ")}</p>
      <p>Intended audience · {draft.intendedAudience}</p>
      <p className="text-fg-2">
        {shared
          ? `Updates the live question for ${question.audience}.`
          : "Only you can see this until you share it."}{" "}
        Answers stay in your chat.
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" disabled={action.busy} onClick={back}>
          Back to wording
        </Button>
        <Button
          disabled={action.busy}
          onClick={() => {
            action.run(async () => {
              const saved =
                question === undefined
                  ? await questionApi.create(draft)
                  : await questionApi.update({
                      ...draft,
                      id: question.id,
                      version: question.version,
                      confirmShared: shared,
                    });
              reportWrote();
              close();
              navigate(discoverPath(saved.id, true));
            });
          }}
        >
          {shared ? "Update for everyone with access" : "Save privately"}
        </Button>
      </div>
      <Problem text={action.problem} />
    </div>
  );
}

function completeQuestion({ text, intendedAudience, requires }: DraftQuestion) {
  return text.trim() !== "" && intendedAudience.trim() !== "" && requires.length > 0;
}
export function QuestionForm({ close, question }: Props): ReactNode {
  const [text, write] = useState(question?.text ?? "");
  const [intendedAudience, change] = useState(question?.intendedAudience ?? "Only me");
  const [requires, set] = useState(question?.requires ?? []);
  const [review, show] = useState(false);
  const draft = { text, requires, intendedAudience };
  const disabled = !completeQuestion(draft);
  if (review) {
    return (
      <Review
        draft={draft}
        {...(question === undefined ? {} : { question })}
        close={close}
        back={() => {
          show(false);
        }}
      />
    );
  }
  return (
    <div className="grid min-w-0 gap-4 text-sm">
      <label>
        Question wording
        <textarea
          value={text}
          rows={3}
          maxLength={2000}
          className={field}
          placeholder="What would you like to ask again?"
          onChange={(e) => {
            write(e.target.value);
          }}
        />
      </label>
      <label>
        Intended audience
        <input
          value={intendedAudience}
          maxLength={300}
          className={field}
          onChange={(e) => {
            change(e.target.value);
          }}
        />
      </label>
      <RequiredData selected={requires} onChange={set} />
      <QuestionActions
        editing={question !== undefined}
        close={close}
        draft={draft}
        disabled={disabled}
        show={show}
      />
    </div>
  );
}

function questionDetails({ text, requires, intendedAudience }: DraftQuestion) {
  return [
    text.trim(),
    requires.length > 0 ? `Use ${requires.join(", ")}.` : "",
    `Intended audience · ${intendedAudience.trim() || "Only me"}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

function QuestionActions({
  editing,
  close,
  draft,
  disabled,
  show,
}: {
  editing: boolean;
  close: () => void;
  draft: DraftQuestion;
  disabled: boolean;
  show: (value: boolean) => void;
}) {
  const chat = usePageChat();
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {editing ? (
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
                text: `Help me draft a reusable question privately in Discover. ${questionDetails(draft)} Check which data it needs. Review the wording and intended audience with me before saving just the question. Do not share it.`,
              });
            }}
          >
            <MessageCircle /> Draft with Dipper
          </Button>
        )
      )}
      <Button
        disabled={disabled}
        onClick={() => {
          show(true);
        }}
      >
        Review question
      </Button>
    </div>
  );
}
