// The driver takes labelled actions only inside the app frame, never a script, URL or selector.
import { setTimeout as delay } from "node:timers/promises";
import type { FrameLocator, Locator, Page } from "playwright";
import { Value } from "typebox/value";
import { CommandError } from "../../errors.ts";
import { withRenderedPage, type RenderTarget } from "../render.ts";
import {
  InteractionTrace,
  MAX_INTERACTION_READS,
  type InteractionRead,
} from "./interaction-read.ts";
import { unmet, type InteractionReport, type StepResult } from "./interaction-result.ts";
import type { InteractionStep } from "./interaction.ts";

const FRAME = '[data-app] iframe[sandbox="allow-scripts"]';
const RUN_TIMEOUT = 150_000;
const ACTION = { timeout: 4000 };
const EXCERPT = 600;

function observeErrors(page: Page, problems: string[]): void {
  page.on("console", (message) => {
    // Never pass through arbitrary console output, form targets, cookies or browser logs.
    if (
      message.type() === "error" &&
      message.text().startsWith("Blocked form submission") &&
      problems.length < 4
    ) {
      problems.push(
        "The sandbox blocked form submission. Use a button with a direct click handler.",
      );
    }
  });
  page.on("pageerror", (error) => {
    if (problems.length < 4) {
      problems.push(`Browser error: ${error.message.slice(0, 240)}`);
    }
  });
}

function targetOf(step: InteractionStep): Pick<StepResult, "action" | "target"> {
  if ("click" in step) {
    return { action: "click", target: step.click };
  }
  if ("fill" in step) {
    return { action: "fill", target: step.fill };
  }
  if ("drag" in step) {
    return { action: "drag", target: step.drag };
  }
  return { action: "select", target: step.select };
}

/** What a drag starts or ends on: what carries the name, or else the text itself. */
async function placeNamed(frame: FrameLocator, name: string): Promise<Locator> {
  for (const named of [
    frame.getByLabel(name, { exact: true }),
    frame.getByRole("button", { name, exact: true }),
  ]) {
    if ((await named.filter({ visible: true }).count()) > 0) {
      return named.filter({ visible: true });
    }
  }
  return frame.getByText(name, { exact: true }).filter({ visible: true });
}

/** Libraries that follow the pointer start a drag only once it has moved, so it goes bit by bit. */
const DRAG_MOVES = 12;

async function act(frame: FrameLocator, step: InteractionStep): Promise<string | undefined> {
  try {
    if ("click" in step) {
      await frame.getByRole("button", { name: step.click, exact: true }).click(ACTION);
    } else if ("fill" in step) {
      await frame.getByLabel(step.fill, { exact: true }).fill(step.value, ACTION);
    } else if ("drag" in step) {
      const to = await placeNamed(frame, step.to);
      await (await placeNamed(frame, step.drag)).dragTo(to, { ...ACTION, steps: DRAG_MOVES });
    } else {
      await frame
        .getByRole("combobox", { name: step.select, exact: true })
        .selectOption({ label: step.value }, ACTION);
    }
    return undefined;
  } catch (error) {
    if (!(error instanceof Error)) {
      throw error;
    }
    const { action, target } = targetOf(step);
    const reason = error.message.includes("strict mode violation")
      ? "More than one control matched."
      : "Check the label, value and whether the control is enabled.";
    return `Couldn't ${action} “${target}”. ${reason}`;
  }
}

interface Screen {
  readonly text: string;
  readonly foundText: boolean;
  readonly total: number;
  readonly reads: InteractionRead[];
  readonly problem?: string;
}

function stepReads(raw: string | null, from: number) {
  const trace: unknown = raw === null ? null : JSON.parse(raw);
  if (!Value.Check(InteractionTrace, trace) || trace.total < from) {
    throw new CommandError(
      "upstream",
      "The app's read trace is missing or invalid. Can't verify this interaction.",
    );
  }
  const { total, reads } = trace;
  const start = reads.length - (total - from);
  if (start < 0) {
    return {
      total,
      reads,
      problem: `More than ${String(MAX_INTERACTION_READS)} reads in one step. Can't verify all reads.`,
    };
  }
  return { total, reads: reads.slice(start) };
}

async function visibleResult(page: Page, wanted?: string) {
  // A read can remove data-ready between locator calls. Keep the body locator
  // independent of readiness so a slow read never uses the short action timeout.
  const body = page.frameLocator(FRAME).locator("body");
  const text = (await body.innerText(ACTION)).replace(/\s+/gu, " ").trim();
  // innerText also lists unselected options. Require a visible matching element.
  const foundText =
    wanted === undefined ||
    (text.includes(wanted) &&
      (await body.getByText(wanted).filter({ visible: true }).first().isVisible()));
  return { text, foundText };
}

async function screen(page: Page, from: number, wanted?: string): Promise<Screen> {
  const problem = page.locator("[data-app] [data-app-error]");
  const ready = page.locator(`${FRAME}[data-ready]`).or(problem).first();
  // Sample the text between two matching host traces. A debounced read may
  // start during sampling; wait for the host again within the run's deadline.
  for (;;) {
    const raw = await ready.getAttribute("data-reads", { timeout: RUN_TIMEOUT });
    if (await problem.isVisible()) {
      return {
        text: "",
        foundText: false,
        total: from,
        reads: [],
        problem: (await problem.innerText()).slice(0, 300),
      };
    }
    const evidence = stepReads(raw, from);
    const visible = await visibleResult(page, wanted);
    if ((await page.locator(FRAME).getAttribute("data-reads")) === raw) {
      return { ...visible, ...evidence };
    }
  }
}

function failures(reads: InteractionRead[], errors: string[], current: Screen): string[] {
  const problems = errors.splice(0);
  if (current.problem !== undefined) {
    problems.push(current.problem);
  }
  for (const read of reads) {
    if (!read.ok) {
      problems.push(`${read.method}: ${read.error ?? "read failed"}`);
    }
  }
  return problems;
}

function sameScreen(a: Screen, b: Screen): boolean {
  return a.text === b.text && a.foundText === b.foundText && a.total === b.total;
}

// A ready frame can still have a pending debounced field handler. Give each screen
// a quiet window of its own, including the opening screen, before the next action.
// Samples don't count time waiting for reads: the host removes data-ready until done.
const QUIET_SAMPLES = 4;
const MAX_SAMPLES = 20;
async function settledScreen(
  page: Page,
  errors: string[],
  satisfied: (screen: Screen) => boolean,
  from = 0,
  wanted?: string,
): Promise<Screen> {
  let current = await screen(page, from, wanted);
  let quiet = 0;
  for (let i = 0; i < MAX_SAMPLES; i++) {
    if (
      current.problem !== undefined ||
      errors.length > 0 ||
      current.reads.some((read) => !read.ok)
    ) {
      return current;
    }
    await delay(200);
    const next = await screen(page, from, wanted);
    quiet = sameScreen(current, next) ? quiet + 1 : 0;
    current = next;
    if (quiet >= QUIET_SAMPLES && satisfied(current)) {
      return current;
    }
  }
  return quiet >= QUIET_SAMPLES
    ? current
    : { ...current, problem: "The app didn't settle after the last change." };
}

async function perform(page: Page, before: Screen, step: InteractionStep, errors: string[]) {
  const failure = await act(page.frameLocator(FRAME), step);
  if (failure !== undefined) {
    errors.push(failure);
  }
  const observed = (after: Screen) => {
    const { reads } = after;
    const changed = before.text !== after.text;
    const missing = unmet(step.expect ?? {}, after.foundText, changed, reads);
    return { reads, changed, missing };
  };
  const after = await settledScreen(
    page,
    errors,
    (current) => observed(current).missing.length === 0,
    before.total,
    step.expect?.text,
  );
  const { reads, changed, missing } = observed(after);
  const result = {
    ...targetOf(step),
    changed,
    reads,
    text: after.text.slice(0, EXCERPT),
    problems: [...failures(reads, errors, after), ...missing],
  };
  return { after, result };
}

/** Only names, roles and disabled states; an accessibility snapshot also contains input values. */
async function controlNames(page: Page): Promise<string[]> {
  const snapshot = await page.frameLocator(FRAME).locator("body").ariaSnapshot(ACTION);
  const controls: string[] = [];
  for (const line of snapshot.split("\n")) {
    const match =
      /^\s*- ((?:button|textbox|combobox|spinbutton|option|searchbox) "[^"]+"(?: \[disabled\])?)/u.exec(
        line,
      );
    if (match?.[1] !== undefined) {
      controls.push(match[1].slice(0, 180));
    }
    if (controls.length >= 40) {
      break;
    }
  }
  return controls;
}

async function exercise(
  page: Page,
  steps: InteractionStep[],
  errors: string[],
): Promise<InteractionReport> {
  let current = await settledScreen(page, errors, () => true);
  const initial = {
    text: current.text.slice(0, EXCERPT),
    reads: current.reads,
    problems: failures(current.reads, errors, current),
  };
  const results: StepResult[] = [];
  let failed = initial.problems.length > 0;
  for (const step of steps) {
    if (failed) {
      break;
    }
    const { after, result } = await perform(page, current, step, errors);
    results.push(result);
    current = after;
    failed = result.problems.length > 0;
  }
  const checked = steps.some((step) => step.expect !== undefined);
  return {
    status: failed ? "failed" : checked ? "passed" : "observed",
    initial,
    steps: results,
    controls: current.problem === undefined ? await controlNames(page) : [],
  };
}

export async function interact(
  target: RenderTarget,
  steps: InteractionStep[],
): Promise<InteractionReport> {
  const errors: string[] = [];
  const deadline = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const signal = AbortSignal.any([deadline.signal, ...(target.signal ? [target.signal] : [])]);
  try {
    return await withRenderedPage(
      { ...target, signal },
      async (page) => exercise(page, steps, errors),
      (page) => {
        observeErrors(page, errors);
        // Counted from the browser's start, so waiting for one takes none of it.
        timer = setTimeout(() => {
          deadline.abort();
        }, RUN_TIMEOUT);
      },
    );
  } catch (error) {
    if (error instanceof CommandError && !deadline.signal.aborted) {
      throw error;
    }
    throw new CommandError(
      "upstream",
      "Couldn't finish the interaction in the app's sandbox. No result was verified.",
      { cause: error },
    );
  } finally {
    clearTimeout(timer);
  }
}

/** Takes the steps on a page that has drawn, to picture what they lead to. Throws if one fails. */
export async function takeSteps(page: Page, steps: InteractionStep[]): Promise<void> {
  const errors: string[] = [];
  observeErrors(page, errors);
  const { status, initial, steps: taken } = await exercise(page, steps, errors);
  if (status === "failed") {
    const problems = [initial, ...taken].flatMap((each) => each.problems);
    throw new CommandError(
      "invalid_input",
      `The steps failed, so no picture was taken. ${problems.join(" ")}`,
    );
  }
}
