// What makes the chat a full page without the person asking (concept/chat.md): running a skill
// that builds something, and an answer too wide for the docked panel while the page beside it
// shows none of the data, so no app is open and it isn't a Data page. Each is an offer, which a
// person who docked the conversation by hand has turned down (panel-size.ts). An answer is judged
// as it arrives, so a conversation opened again later stays as the panel is.
import { readsDataset, type SkillSummary } from "@dipper/core/browser";
import type { OpenAppStore } from "../data/open-app.ts";
import { offerFullPage } from "./panel-size.ts";
import { skillRun } from "./skills.ts";
import type { ShownAnswer, StreamEvent } from "@dipper/agent/browser";

/** The most columns of a table the docked panel shows without scrolling it sideways. */
const MOST_COLUMNS = 5;

/** Whether the message runs a skill that opens the chat as a full page, such as /build-a-cube. */
export function runsFullPage(text: string, skills: readonly SkillSummary[]): boolean {
  return skillRun(text, skills)?.skill.fullPage === true;
}

/** How many columns the answer's table shows. None when it is a chart. */
function tableColumns({ app, result }: ShownAnswer): number {
  const fill = Array.isArray(app.layout) ? undefined : app.layout.fill;
  if (fill === undefined || !readsDataset(fill) || fill.type !== "table") {
    return 0;
  }
  return fill.columns?.length ?? result.columns.length;
}

/** Whether the answer is a table with more columns than the docked panel has room for. */
export function isWide(answer: ShownAnswer): boolean {
  return tableColumns(answer) > MOST_COLUMNS;
}

/** Whether the page shows data the person may be asking about: an open app, or a Data page. */
function showsData(store: OpenAppStore): boolean {
  const { pathname } = window.location;
  return store.get() !== undefined || pathname === "/data" || pathname.startsWith("/data/");
}

/**
 * Offers the panel a full page as the agent's events ask for one: it loaded a skill that builds
 * something, or, beside a page that shows no data, it showed a wide table or a second answer in
 * one reply.
 */
export function fullPageOffers(store: OpenAppStore): (event: StreamEvent) => void {
  let answers = 0;
  const answered = (answer: ShownAnswer): void => {
    answers += 1;
    if ((answers > 1 || isWide(answer)) && !showsData(store)) {
      offerFullPage();
    }
  };
  return (event) => {
    if (event.type === "full_page") {
      offerFullPage();
    } else if (event.type === "run_start") {
      answers = 0;
    } else if (event.type === "tool_end" && event.answer !== undefined) {
      answered(event.answer);
    }
  };
}
