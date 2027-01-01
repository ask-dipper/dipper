// What a dbt model's draft shows from its preview on the Models layer
// (concept/interface.md#drafts-in-the-app): its latest check above the columns, and the SQL and
// YAML as publishing would change them.
import type { SayOf } from "@dipper/wording";
import { counted, formatCount } from "../../data/format.ts";
import { inFlight } from "../../data/run-status.ts";
import type { DbtModelPreview } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { FileDiff } from "../../drafts/file-diff.tsx";
import { sinceText } from "../../data/when.ts";
import type { Clock } from "../../data/clock.ts";
import { useWording } from "../../wording/level.tsx";
import { DATA } from "../../wording/data.ts";

type Check = NonNullable<DbtModelPreview["check"]>;

const AGAIN = "Ask Dipper to check it, then publish once it passes.";

/** Where a failed check stopped, in plain words, for a check that gives no reason. */
const STEP: Readonly<Record<NonNullable<Check["step"]>, "stepParse" | "stepRules" | "stepBuild">> =
  {
    parse: "stepParse",
    rules: "stepRules",
    build: "stepBuild",
  };

/** Whether the latest check built this version and passed, so the draft may be published. */
export function checkPassed(check: Check | undefined): boolean {
  return check?.current === true && check.run.status === "succeeded" && (check.failed ?? 0) === 0;
}

/** How the tests went, such as "all 3 tests passed". One set only to warn didn't pass. */
function testWords(check: Check): string | undefined {
  const tests = check.nodes.filter(({ node }) => /^(?:unit_)?test\./u.test(node));
  const passed = tests.filter(({ status }) => status === "pass").length;
  if (tests.length === 0) {
    return undefined;
  }
  return passed === tests.length
    ? `all ${counted(passed, "test")} passed`
    : `${formatCount(passed)} of ${counted(tests.length, "test")} passed`;
}

/** How a passed check went: the rows it built, where the warehouse says, and the tests it ran. */
function passedWords(check: Check, model: string, clock: Clock | undefined): string {
  const { endedAt } = check.run;
  const when =
    endedAt === undefined || clock === undefined
      ? ""
      : ` ${sinceText(endedAt, clock.now, clock.timezone)}`;
  const rows = check.nodes.find(
    ({ node }) => node.startsWith("model.") && node.endsWith(`.${model}`),
  )?.rows;
  const built = rows === undefined ? undefined : `it built ${counted(rows, "row")}`;
  const how = [built, testWords(check)].filter((each) => each !== undefined).join(", and ");
  return `The check passed${when}.${how === "" ? "" : ` ${how.charAt(0).toUpperCase()}${how.slice(1)}.`}`;
}

/** dbt's name for a model or test without its kind, its project, and a test's trailing hash. */
function nodeName(node: string): string {
  const [kind, , ...rest] = node.split(".");
  return (kind === "test" && rest.length > 1 ? rest.slice(0, -1) : rest).join(".");
}

/** What went wrong with one model or test, without the macros dbt was in at the time. */
function nodeProblem({ node, status, failures, message }: Check["nodes"][number]): string {
  const why =
    status === "fail" && failures !== undefined
      ? `${counted(failures, "row")} broke this test`
      : (message?.split(" > in macro ")[0] ?? "it didn’t build");
  return `${nodeName(node)}: ${why}`;
}

/** Everything a failed check found: each rule the draft breaks, or each model and test that failed. */
function problemsOf(check: Check): string[] {
  return check.problems.length > 0
    ? check.problems.map(({ message }) => message)
    : check.nodes.filter(({ status }) => status === "error" || status === "fail").map(nodeProblem);
}

/** Why a check didn't pass, in one line. What it found is listed below the line, so it isn't here. */
function endedWords(check: Check, say: SayOf<typeof DATA>): string {
  if (check.run.status === "canceled") {
    return `The check was canceled. ${AGAIN}`;
  }
  const step = check.step === undefined ? undefined : say(STEP[check.step]);
  const why = problemsOf(check).length > 0 ? step : (check.reason?.replace(/\.$/u, "") ?? step);
  return `The check failed${why === undefined ? "" : `: ${why}`}. Ask Dipper to fix it and check it again.`;
}

/** The check in one line: passed, running, failed and why, or not run on this version. */
function checkWords(
  { check, model }: Pick<DbtModelPreview, "check" | "model">,
  clock: Clock | undefined,
  say: SayOf<typeof DATA>,
): string {
  if (check === undefined) {
    return `Not checked yet. ${AGAIN}`;
  }
  if (!check.current) {
    return `The last check built an earlier version of the draft. ${AGAIN}`;
  }
  if (inFlight(check.run.status)) {
    return "Checking now. Publish once the check passes.";
  }
  if (checkPassed(check)) {
    return passedWords(check, model, clock);
  }
  return endedWords(check, say);
}

interface CheckLineProps {
  readonly preview: DbtModelPreview;
  readonly clock: Clock | undefined;
}

/** The latest check, each problem it found, and a flag on personal data the draft removes. */
export function CheckLine({ preview, clock }: CheckLineProps): ReactNode {
  const say = useWording(DATA);
  const { check, unflagged } = preview;
  const problems = check?.current === true ? problemsOf(check) : [];
  return (
    <div className="flex flex-col gap-1.5 py-3 text-label">
      <p className={checkPassed(check) ? "text-good" : "text-fg-2"}>
        {checkWords(preview, clock, say)}
      </p>
      {problems.length === 0 ? null : (
        <ul className="list-disc pl-5 text-fg-2">
          {problems.map((problem) => (
            <li key={problem} className="wrap-anywhere">
              {problem}
            </li>
          ))}
        </ul>
      )}
      {unflagged.length === 0 ? null : (
        <p className="text-warning">
          Publishing stops flagging {unflagged.join(", ")} as personal data.
        </p>
      )}
    </div>
  );
}

/** Each file the draft changes, as it is now against what publishing would write. */
export function FileChanges({ files }: { files: DbtModelPreview["files"] }): ReactNode {
  const changed = files.filter(({ before, text }) => before !== text);
  if (changed.length === 0) {
    return <p className="py-6 text-label text-fg-2">The draft changes nothing in the files.</p>;
  }
  return (
    <div className="flex flex-col gap-3 py-3">
      {changed.map(({ file, before, text }) => (
        <FileDiff key={file} file={file} before={before} after={text} />
      ))}
    </div>
  );
}
