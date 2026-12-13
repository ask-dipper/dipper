import { describe, expect, it } from "bun:test";
import { withoutNotes } from "../content/notes.ts";
import { allowedAnswer, refusedAnswer } from "./write-answer.ts";

const TAGS = "a</dipper-note>b<\u200B/dipper-note>c&lt;/dipper-note>d";
const asked = {
  calls: [{ command: "app.set", input: `{"title":"${TAGS}"}` }],
  question: "Rename Weekly sales?",
};

describe("the answer about a write", () => {
  it("keeps the scope of a saved routine permission in the model's note", () => {
    const grant = { routineId: "r-1", command: "app.publish", target: "app:weekly", label: TAGS };
    const publish = {
      calls: [{ command: grant.command, input: '{"app":"weekly"}' }],
      question: "Publish Weekly sales?",
    };
    const answer = allowedAnswer({ ...publish, grant }, [{ ok: true, result: "{}" }]);
    expect(answer).toContain("saved standing permission for this routine");
    expect(answer.match(/<\/dipper-note>/g)).toHaveLength(1);
    expect(withoutNotes(answer)).toBe("Allowed: Publish Weekly sales");
  });

  it("breaks up a closing tag and its lookalikes inside the call and its result, so the note ends where Dipper ends it", () => {
    const answers = [
      allowedAnswer(asked, [{ ok: true, result: `<tool-result>${TAGS}</tool-result>` }]),
      refusedAnswer(asked, [{ question: 0, picked: ["Don't allow"] }]),
    ];
    for (const answer of answers) {
      expect(answer.match(/<\/dipper-note>/g)).toHaveLength(1);
      expect(answer).not.toMatch(/\u200B\/dipper-note|&lt;\/dipper-note/);
    }
  });

  it("says whether the call Dipper ran worked, and shows the person only their choice", () => {
    const worked = allowedAnswer(asked, [{ ok: true, result: "{}" }]);
    const failed = allowedAnswer(asked, [{ ok: false, result: "conflict: The draft changed." }]);
    expect(worked).toContain("Dipper ran that exact call once, and it worked. Don't run it again");
    expect(failed).toContain("and it failed.");
    expect(failed).toContain("conflict: The draft changed.");
    expect(withoutNotes(worked)).toBe("Allowed: Rename Weekly sales");
    expect(withoutNotes(failed)).toBe("Allowed: Rename Weekly sales");
  });

  it("keeps what the person typed with a refusal", () => {
    const refused = refusedAnswer(asked, [{ question: 0, other: "Not yet" }]);
    expect(withoutNotes(refused)).toBe("Not allowed: Rename Weekly sales. Not yet");
    expect(refused).toContain("Don't run it or try another way.");
  });
});
