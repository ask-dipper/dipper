// The view MCP hosts such as Claude.ai draw query's and get_app's results in
// (concept/external-mcp.md): a query's rows, or an app with working inputs. It reaches Dipper only
// through the host, which calls Dipper's MCP tools for it.
import {
  ArchivedApp,
  LiveApp,
  QueryResult,
  type App,
  type ThemeResult,
  type Weekday,
} from "@dipper/core/browser";
import { App as McpApp } from "@modelcontextprotocol/ext-apps";
import { useCallback, useMemo, useState, type ReactNode, type RefCallback } from "react";
import { createRoot } from "react-dom/client";
import { Compile } from "typebox/schema";
import { Value } from "typebox/value";
import type { AppApi, Inputs } from "../api.ts";
import { hostApi, toolAnswer, type Host } from "../host-api.ts";
import { Loaded } from "../states/loaded.tsx";
import { LOADING, useLoad } from "../data/load.ts";
import { AppView } from "../app-view/app-view.tsx";
import { dayOf } from "../data/when.ts";
import type { Clock } from "../data/clock.ts";
import { showHostMode } from "../theme/mode.ts";
import { QueryView } from "./query-view.tsx";

/** The host, which also tells the model what the person sees. */
interface ViewHost extends Host {
  readonly updateModelContext: (params: {
    content: { type: "text"; text: string }[];
    structuredContent: Record<string, unknown>;
  }) => Promise<unknown>;
}

/** Connects to the host, and draws each tool result it sends, or why there is none. */
export function startView(element: HTMLElement): void {
  const host = new McpApp({ name: "Dipper", version: "0.0.0" });
  const view = viewIn(element, host);
  host.addEventListener("toolresult", view.result);
  // The person denied the call, or the host stopped it, so no result is coming.
  host.addEventListener("toolcancelled", view.cancelled);
  // Light or dark as the chat app shows it (concept/themes.md, "Inside chat apps").
  showHostMode(undefined);
  host.addEventListener("hostcontextchanged", ({ theme }) => {
    if (theme !== undefined) {
      showHostMode(theme);
    }
  });
  host.connect().then(() => {
    showHostMode(host.getHostContext()?.theme);
  }, view.unconnected);
}

/** What the view draws in its element as the host tells it what happened. */
interface ViewSteps {
  /** Draws a tool's result. */
  readonly result: (reply: unknown) => void;
  /** Says the tool call was denied or cancelled, in place of the loading line. */
  readonly cancelled: () => void;
  /** Says the view couldn't connect to the host, in place of the loading line. */
  readonly unconnected: () => void;
}

/** Draws the loading line in the element, and returns what replaces it. */
function viewIn(element: HTMLElement, host: ViewHost): ViewSteps {
  const root = createRoot(element);
  root.render(<Loaded load={LOADING}>{() => null}</Loaded>);
  return {
    result: (reply) => {
      root.render(<ToolView reply={reply} host={host} />);
    },
    cancelled: () => {
      root.render(
        <ViewNote text="The request was stopped before it finished, so there is nothing to show." />,
      );
    },
    unconnected: () => {
      root.render(
        <ViewNote text="Dipper couldn't connect to this chat. Ask the assistant again." />,
      );
    },
  };
}

/** A line in place of a result, such as why there is none. */
function ViewNote({ text }: { readonly text: string }): ReactNode {
  return (
    <p role="status" className="p-4 text-body text-fg-2">
      {text}
    </p>
  );
}

/** The look a result draws in when the host won't fetch Dipper's: no brand colors, Monday weeks. */
const PLAIN_THEME: ThemeResult = { chart: { light: {}, dark: {} }, colors: {} };

function plainCalendar(): { readonly weekStart: Weekday; readonly timezone: string } {
  return { weekStart: "monday", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
}

const queryResponse = Compile(QueryResult);

/** Draws a tool's reply: an app from get_app, or a query's rows. */
function ToolView({ reply, host }: { reply: unknown; host: ViewHost }): ReactNode {
  const api = useMemo(() => hostApi(host), [host]);
  const load = useLoad(
    useCallback(async () => {
      const answer = toolAnswer(reply);
      // The rows came with the reply, so a host that refuses these calls still gets them drawn.
      const [theme, calendar] = await Promise.all([
        api.theme().catch(() => PLAIN_THEME),
        api.calendar().catch(plainCalendar),
      ]);
      return { answer, theme, calendar };
    }, [reply, api]),
  );
  return (
    <Loaded load={load}>
      {({ answer: { result, asOf, queryContext }, theme, calendar: { weekStart, timezone } }) => {
        if (Value.Check(LiveApp, result)) {
          const props = { app: result, theme, weekStart, timezone, api, host };
          return <AppInChat key={result.id} {...props} />;
        }
        if (queryResponse.Check(result)) {
          return <QueryView {...{ result, theme, asOf, timezone, queryContext }} />;
        }
        if (Value.Check(ArchivedApp, result)) {
          return <ArchivedInChat clock={{ now: new Date(), timezone }} app={result} />;
        }
        return <p role="alert">Dipper can&apos;t draw this result.</p>;
      }}
    </Loaded>
  );
}

/** An archived app: who archived it and when, since it has no layout to draw. */
function ArchivedInChat({
  app,
  clock,
}: {
  readonly app: ArchivedApp;
  readonly clock: Clock;
}): ReactNode {
  const { by, at } = app.archived;
  return (
    <p role="status" className="p-4 text-body text-fg-2">
      {app.title} is archived. {by} archived it on{" "}
      <time dateTime={at}>{dayOf(at, clock.now, clock.timezone)}</time>.
    </p>
  );
}

/**
 * The width an app is laid out at in a chat: a laptop's. A narrower frame, such as Claude's, shows
 * the app shrunk to fit, so the whole app is in view and wide components keep their columns.
 */
const APP_WIDTH = 1080;

interface AppInChatProps {
  readonly app: App;
  readonly theme: ThemeResult;
  readonly weekStart: Weekday;
  readonly timezone: string;
  readonly api: AppApi;
  readonly host: ViewHost;
}

/**
 * The app, which tells the model the input values after each change. When the host won't take
 * them, a line says the assistant may not see what is on screen.
 */
function AppInChat({ app, host, ...page }: AppInChatProps): ReactNode {
  const [unseen, setUnseen] = useState(false);
  const report = useCallback(
    (inputs: Inputs) => {
      const text =
        `The person set app ${app.id}'s inputs to ${JSON.stringify(inputs)}. For the numbers ` +
        "on screen, run dataset.run with these inputs through run_read_command. Inputs left out take " +
        "their defaults.";
      host
        .updateModelContext({
          content: [{ type: "text", text }],
          structuredContent: { app: app.id, inputs },
        })
        .then(
          () => {
            setUnseen(false);
          },
          () => {
            setUnseen(true);
          },
        );
    },
    [app.id, host],
  );
  const [frame, zoom] = useFit(APP_WIDTH);
  // The host sizes the frame to its content, so a layout that fills the page needs a height.
  return (
    <div ref={frame}>
      {unseen ? (
        <p role="status" className="p-2 text-body text-fg-2">
          The assistant may not see the values on screen, so its answers may use the app&apos;s
          defaults.
        </p>
      ) : null}
      <div
        className="flex min-h-[600px] flex-col"
        style={zoom < 1 ? { width: APP_WIDTH, zoom } : undefined}
      >
        <AppView app={app} {...page} onInputsChange={report} />
      </div>
    </div>
  );
}

/** How much to shrink content `width` pixels wide to fit the element's width, at most 1. */
function useFit(width: number): [RefCallback<HTMLElement>, number] {
  const [zoom, setZoom] = useState(1);
  const ref = useCallback(
    (element: HTMLElement | null) => {
      if (element === null) {
        return;
      }
      const observer = new ResizeObserver(([entry]) => {
        if (entry !== undefined) {
          setZoom(Math.min(1, entry.contentRect.width / width));
        }
      });
      observer.observe(element);
      return () => {
        observer.disconnect();
      };
    },
    [width],
  );
  return [ref, zoom];
}
