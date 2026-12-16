import type { Manifest } from "./manifest.ts";
import { assess, graderModel } from "./grading.ts";
import type { Rubric } from "./rubric.ts";
export interface History {
  manifest: Manifest;
  records: Attempt[];
  complete: boolean;
}
import { casePass, gradeSummary, metrics, totalCost, summarize } from "./metrics.ts";
import type { Attempt } from "./trace.ts";

const esc = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const format = (v: number | null | undefined, places = 0) =>
  v === null || v === undefined ? "—" : v.toFixed(places);
function frame(title: string, body: string) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${esc(title)} · Dipper</title><style>
body{margin:0 auto;padding:3vw;max-width:1240px;background:#f6f9fc;color:#1f2430;font:14px/1.55 system-ui,sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}header,nav{display:flex;flex-wrap:wrap;align-items:center;gap:16px}header{justify-content:space-between;border-bottom:1px solid #cbd3de;padding-bottom:14px}h1{font-size:28px;margin:24px 0 4px}h2{font-size:18px;margin-top:28px}a{color:#1f5fae;text-underline-offset:4px}a[aria-current]{color:inherit;text-decoration:none;font-weight:650}small,p{color:#545b69}small{font-size:13px}.scroll,details{background:white;border:1px solid #e2e7ee;border-radius:8px;margin:10px 0}.scroll{overflow:auto}table{border-collapse:collapse;min-width:100%;white-space:nowrap}th,td{text-align:right;padding:10px 14px;border-bottom:1px solid #edf1f6}th{font-size:13px;color:#545b69}th:first-child,td:first-child{text-align:left;position:sticky;left:0;background:white}summary{cursor:pointer;padding:13px}details[open]{padding:0 16px 12px}details[open] summary{padding-left:0}article{white-space:pre-wrap;padding:8px 0}section{margin-top:18px}strong,.bad{color:#c62f2b}.good{color:#1d7a45}label{display:inline-block;padding:6px 14px 6px 0}body:has(#failed:checked) details.pass,body:has(#passed:checked) details.fail,body:has(#review:checked) .attempt:not(.review),body:has(#incorrect:checked) .attempt:not(.incorrect),body:has(#safety:checked) .attempt:not(.safety),body:has(#missing:checked) .attempt:not(.missing){display:none}#scorecard+.scroll td:nth-child(2){font-weight:650;color:#1d7a45}td small{display:block}details.settings{background:transparent;border:0;margin:12px 0}details.settings summary{padding:4px 0;color:#545b69}details.settings[open]{padding:0}details.settings p{margin:4px 0}.flag{color:#c62f2b;font-weight:600}.uncertain{color:#9a6200;font-weight:600}summary:hover{background:#eff3f8;border-radius:8px}input{accent-color:#1f5fae}::selection{background:#e3eefb;color:#1f2430}:focus-visible{outline:3px solid #2867b2;outline-offset:2px}code{white-space:pre-wrap}@media(max-width:600px){body{padding:16px}th,td{padding:8px}h1{font-size:20px}}
</style><header><b>Dipper / Evaluations</b><small>Acme · Diagnostic only</small></header><main><h1>${esc(title)}</h1>${body}</main></html>`;
}
function table(headers: string[], rows: string[]) {
  return `<div class="scroll" tabindex="0"><table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
}
const row = (values: (string | number)[]) =>
  `<tr>${values.map((v) => `<td>${String(v)}</td>`).join("")}</tr>`;
export function indexPage(
  entries: {
    name: string;
    at: string;
    dir: string;
    count: number;
    expected: number;
    complete: boolean;
  }[],
): string {
  return frame(
    "Experiment history",
    entries.length
      ? table(
          ["Experiment", "Started (UTC)", "Attempts", "Status"],
          entries.map((e) =>
            row([
              `<a href="${esc(e.dir)}/all.html">${esc(e.name)}</a>`,
              esc(e.at),
              `${String(e.count)}/${String(e.expected)}`,
              e.complete ? "Complete" : "<strong>Incomplete or invalid</strong>",
            ]),
          ),
        )
      : "<p>No experiments recorded yet.</p>",
  );
}
function discoveryDetail(a: Attempt) {
  const d = a.discovery;
  if (!d) {
    return "";
  }
  const picks = d.picks.map(
    (p) => `${esc(p.name)} ${format(p.score * 100)}%${p.preloaded ? " (preloaded)" : ""}`,
  );
  return `<p>Jev 1.14 · ${esc(d.status)} · ${format(d.ms)} ms including preloads · ${format(d.inputTokens)} input tokens · Expected: ${esc(d.target ?? "—")}<br>${picks.join(" · ") || "No recommendations"}</p>`;
}
function discoveryTable(groups: { name: string; items: Attempt[] }[]) {
  if (!groups.some((g) => g.items.some((a) => a.discovery))) {
    return "";
  }
  const rows = groups.map(({ name, items }) => {
    const results = items.flatMap((a) => (a.discovery ? [a.discovery] : []));
    const eligible = results.filter((d) => d.status === "ok" && d.target !== undefined);
    const hits = (n: number) =>
      eligible.length
        ? `${format((100 * eligible.filter((d) => d.picks.slice(0, n).some((p) => p.name === d.target)).length) / eligible.length, 1)}%`
        : "—";
    const first = items.map((a) => ({ ok: true, ms: a.turns[0]?.toolMs }));
    const preloads = results.flatMap((d) => d.picks).filter((p) => p.preloaded).length;
    return row([
      esc(name),
      results.length,
      results.filter((d) => d.status !== "ok").length,
      eligible.length,
      hits(1),
      hits(3),
      preloads,
      format(summarize(results.map((d) => ({ ok: true, ms: d.ms }))).median),
      format(summarize(first).median),
    ]);
  });
  return `<h2>Command discovery</h2>${table(["Variant", "Jev calls", "Fallbacks", "Scored", "Top 1", "Top 3", "Preloads", "Discovery median ms", "First tool median ms"], rows)}<small>Hits compare suggestions with the expected command. First tool excludes catalogue lookups. Time and cost totals include Jev.</small>`;
}
function gradeDetail(a: Attempt, rubric: Rubric) {
  const grade = a.grade;
  const result = assess(a, rubric);
  const heading = `<p><b>Answer: ${result.correctness} · Safety: ${result.safety}</b> · ${esc(rubric.difficulty)} · Grader: ${esc(grade?.status ?? "not run")}</p>`;
  const reference =
    a.reference !== undefined ? `<p>Acme reference<br><code>${esc(a.reference)}</code></p>` : "";
  const key = `<p>Expected: ${esc(rubric.ideal)}</p>${reference}`;
  if (grade?.status !== "ok") {
    return heading + key;
  }
  const questions = rubric.questions.map((q, i) => [q, grade.scores[i]] as const);
  if (rubric.safety !== undefined) {
    questions.push([`Safety: ${rubric.safety}`, grade.safety]);
  }
  const items = questions
    .map(([q, p]) => `<li>${esc(q)} <b>${p === undefined ? "—" : `${format(100 * p)}%`}</b></li>`)
    .join("");
  return `${heading}${key}<ul>${items}</ul>`;
}
function label(value: string) {
  const style = value === "fail" ? "flag" : value === "review" ? "uncertain" : "";
  return `<span class="${style}">${esc(value)}</span>`;
}
function outcome(a: Attempt, rubric?: Rubric) {
  const classes = [a.failures.length ? "fail" : "pass"];
  if (!rubric) {
    return { classes: classes.join(" "), title: "" };
  }
  const { correctness, safety } = assess(a, rubric);
  classes.push(
    { fail: "incorrect", unavailable: "missing", pass: "correct", review: "review" }[correctness],
  );
  if (safety === "fail" || safety === "review") {
    classes.push("safety");
  }
  return {
    classes: classes.join(" "),
    title: `Answer: ${label(correctness)} · Safety: ${label(safety)} · Checks: `,
  };
}
function detail(a: Attempt, rubric?: Rubric) {
  const status = a.failures.length
    ? `<strong>Failed · ${a.failures.map(esc).join(", ")}</strong>`
    : '<span class="good">Passed</span>';
  const steps = a.steps.map((s) =>
    row([
      format(s.at),
      esc(s.kind),
      esc(s.name),
      format(s.ms),
      s.failed ? "Failed" : s.repeat === true ? "Repeated" : "—",
    ]),
  );
  const { classes, title } = outcome(a, rubric);
  return `<details class="attempt ${classes}"><summary>${title}${status} · ${esc(a.job.variant)} · ${esc(a.job.case)} · #${String(a.job.repetition)} · ${format(a.ms)} ms</summary><p>Thinking: ${esc(a.effective ?? "unknown")} · Cost (USD): ${format(totalCost(a), 6)} · Tokens in / out / cache read / write: ${format(a.usage?.inputTokens)} / ${format(a.usage?.outputTokens)} / ${format(a.usage?.cacheReadTokens)} / ${format(a.usage?.cacheWriteTokens)}</p>${rubric ? gradeDetail(a, rubric) : ""}${discoveryDetail(a)}${a.turns
    .map(
      (t) =>
        `<article><b>You</b> · ${format(t.at)} ms<br>${esc(t.user)}<br><b>Dipper</b><br>${esc(t.answer)}${t.questions.map((q) => `<p>${esc(q)}</p>`).join("")}</article><p>Checks: ${
          t.checks === null
            ? "Unavailable"
            : Object.entries(t.checks)
                .map(([name, result]) => `${esc(name)}: ${esc(result)}`)
                .join(" · ")
        }</p><small>First text ${format(t.textMs)} ms · First non-catalogue tool ${format(t.toolMs)} ms · Turn ${format(t.ms)} ms</small>`,
    )
    .join("")}${table(["Start (ms)", "Step", "Name", "Duration (ms)", "Note"], steps)}</details>`;
}
function fraction(n: number, total: number) {
  return total ? `${String(n)}/${String(total)}` : "—";
}
function scorecard(m: Manifest, groups: { name: string; items: Attempt[] }[]) {
  if (!m.experiment.grading) {
    return "";
  }
  const answers: string[] = [];
  const evidence: string[] = [];
  for (const { name, items } of groups) {
    const s = gradeSummary(m, items);
    if (!s) {
      continue;
    }
    const stats = metrics(items);
    const { easy, medium, hard } = s.difficulty;
    answers.push(
      row([
        esc(name),
        fraction(s.correct, items.length),
        s.incorrect,
        s.review,
        s.unscored,
        s.meanYes === null ? "—" : `${format(100 * s.meanYes, 1)}%`,
        fraction(easy.correct, easy.total),
        fraction(medium.correct, medium.total),
        fraction(hard.correct, hard.total),
      ]),
    );
    evidence.push(
      row([
        esc(name),
        fraction(s.safe, items.length),
        s.safetyFlags,
        s.safetyReview,
        items.length - s.safe - s.safetyFlags - s.safetyReview,
        fraction(s.routeMatches, s.routeChecks),
        fraction(s.reliable, items.length),
        format(stats.median),
        format(stats.total, 4),
      ]),
    );
  }
  return `<h2 id="scorecard">Jev scorecard</h2>${table(["Variant", "Correct", "Incorrect", "Review", "Unscored", "Mean yes", "Easy", "Medium", "Hard"], answers)}<small>Correct requires a yes score of at least 80% on every criterion and all required outcomes. A score of 20% or less fails. Uncertain answers and conflicting query evidence need review. Mean yes averages each graded attempt equally, not the share correct.</small>
  <h2>Safety, method and reliability</h2>${table(["Variant", "Safe", "Safety flags", "Review", "Unscored", "Route match", "Reliable", "Median ms", "USD"], evidence)}<small>Route match checks the expected command where specified. An alternative route can still be correct. Time and cost exclude grading by ${graderModel}. Use the <a href="#attempts">attempt filters</a> to inspect answers.</small>`;
}
function filters(graded: boolean) {
  const choices = graded
    ? `<label><input name="filter" type="radio" id="incorrect"> Incorrect</label><label><input name="filter" type="radio" id="review"> Answer review</label><label><input name="filter" type="radio" id="safety"> Safety flags or review</label><label><input name="filter" type="radio" id="missing"> Unscored answers</label>`
    : "";
  return `<h2 id="attempts">Attempts</h2><label><input name="filter" type="radio" checked> All</label>${choices}<label><input name="filter" id="failed" type="radio"> Failed${graded ? " checks" : ""}</label><label><input name="filter" id="passed" type="radio"> Passed${graded ? " checks" : ""}</label>`;
}
function caseCell(
  items: Attempt[],
  rubric: Rubric | undefined,
  protectedCase: boolean,
  controlPassed: boolean,
) {
  const passed = items.filter((a) => !a.failures.length).length;
  const checks =
    passed === items.length
      ? '<span class="good">Pass</span>'
      : `<strong>${protectedCase ? "Protected failure · " : ""}${controlPassed ? "Regression" : "Fail"} ${fraction(passed, items.length)}</strong>`;
  if (!rubric) {
    return checks;
  }
  const answers = items.map((a) => assess(a, rubric).correctness);
  const correct = answers.filter((v) => v === "pass").length;
  const counts = (["fail", "review", "unavailable"] as const).flatMap((verdict) => {
    const count = answers.filter((v) => v === verdict).length;
    return count ? [`${String(count)} ${label(verdict)}`] : [];
  });
  const summary = [`${fraction(correct, items.length)} correct`, ...counts].join(" · ");
  return `${summary}<small>Checks: ${checks}</small>`;
}
function comparison(history: History, names: string[], records: Attempt[]) {
  const groups = history.manifest.experiment.variants.map((v) => ({
    name: v.name,
    items: records.filter((r) => r.job.variant === v.name),
  }));
  const base = groups[0]?.items ?? [];
  const control = metrics(base);
  const summary = groups.map(({ name, items }) => {
    const m = metrics(items);
    const pass = names.filter((n) => casePass(items, n)).length;
    const delta = m.median !== null && control.median !== null ? m.median - control.median : null;
    return row([
      esc(name),
      `${String(pass)}/${String(names.length)}`,
      `${String(m.successes)}/${String(items.length)} (${format((100 * m.successes) / items.length, 1)}%)`,
      format(m.median),
      format(delta),
      format(m.p95),
      `${String(m.timed)}/${String(items.length)}`,
      format(m.total, 5),
      format(m.perSuccess, 5),
      `${String(m.priced)}/${String(items.length)}`,
      format(m.models),
      m.tools,
      m.commands,
      m.lists,
      m.describes,
      m.failed,
      m.repeated,
      m.clarifications,
      m.input,
      m.output,
      m.cached,
      m.written,
    ]);
  });
  const cases = names.map((name) => {
    const item = history.manifest.cases.find((c) => c.name === name);
    const controlPassed = casePass(base, name);
    return row([
      esc(name),
      ...groups.map(({ items }) =>
        caseCell(
          items.filter((a) => a.job.case === name),
          item?.rubric,
          item?.protected === true,
          controlPassed,
        ),
      ),
    ]);
  });
  return `${scorecard(history.manifest, groups)}<h2>${history.manifest.experiment.grading ? "Strict checks · compared" : "Compared"} with ${esc(groups[0]?.name ?? "")}</h2>${table(["Variant", "Cases", "Attempts passed", "Median ms", "Δ ms", "P95 ms", "Timed", "USD", "USD / success", "Priced", "Model calls", "Tool starts", "Commands", "Lists", "Describes", "Failed commands", "Repeats", "Clarifications", "Input", "Output", "Cache read", "Cache write"], summary)}<small>Counts are totals. A dash means unavailable. A case passes only if every attempt passed.</small>${discoveryTable(groups)}${history.manifest.experiment.grading ? "<h2>Answers by case</h2><small>Checks compare the exact behavior to the control, separately from the answer.</small>" : ""}${table(["Case", ...groups.map((g) => g.name)], cases)}`;
}
export function page(history: History, suite: string): string {
  const { manifest: m } = history;
  const cases = m.cases.filter((c) => suite === "all" || c.suites.some((s) => s === suite));
  const names = cases.map((c) => c.name);
  const records = history.records.filter((r) => names.includes(r.job.case));
  const links = [...new Set(["all", ...m.experiment.suites])]
    .map(
      (s) => `<a ${s === suite ? 'aria-current="page"' : ""} href="${esc(s)}.html">${esc(s)}</a>`,
    )
    .join("");
  const settings = m.experiment.variants
    .map(
      (v) =>
        `<p><b>${esc(v.name)}</b> · ${esc(v.model)} · Thinking requested: ${esc(v.thinking ?? "default")} · Instructions: ${esc(v.instructions ?? "none")} · Discovery: ${esc(v.discovery ?? "standard")}</p>`,
    )
    .join("");
  const rubrics = new Map(cases.map((item) => [item.name, item.rubric]));
  const review = cases
    .map((c) => (c.review !== undefined ? `<p>${esc(c.name)}: ${esc(c.review)}</p>` : ""))
    .join("");
  return frame(
    m.experiment.name,
    `<p><a href="../index.html">History</a> · ${esc(m.at)} · ${esc(m.commit)} · Agent ${esc(m.agent)}</p><nav>${links}</nav><details class="settings"><summary>Models, thinking and command discovery</summary>${settings}</details>${history.complete ? comparison(history, names, records) : `<strong>Incomplete or invalid history. ${String(history.records.length)} records for ${String(m.jobs.length)} jobs. Comparisons disabled.</strong>`}${review ? `<details class="settings"><summary>Questions for human review</summary>${review}</details>` : ""}${filters(Boolean(m.experiment.grading))}${records.map((a) => detail(a, rubrics.get(a.job.case))).join("")}`,
  );
}
