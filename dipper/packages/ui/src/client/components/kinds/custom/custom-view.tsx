// A card whose body is code, its app's own or a component everyone here shares (concept/custom-components.md). Dipper owns the
// card: its title, menus, loading, restricted and failed states, and its data. The code draws in a
// sandboxed frame inside it, and one that fails leaves the rest of the app working.
import { cardReads, custom, type CustomComponent, type DraftView } from "@dipper/core/browser";
import { MessageCircleIcon } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useMemo, useState, type ReactNode } from "react";
import { Value } from "typebox/value";
import { Button } from "../../../../vendor/shadcn/button.tsx";
import type { ComponentBundle, Inputs } from "../../../api.ts";
import { Frame } from "../../frame.tsx";
import { useLoad, type Load } from "../../../data/load.ts";
import { useReportDrawn } from "../../../data/ready.tsx";
import { useSearch } from "../../../navigation/location.tsx";
import { ActionApprovalDialog } from "../../action-approval-dialog.tsx";
import { errorMessage } from "../../../custom-app/error-message.ts";
import { usePageChat } from "../../../page-chat.ts";
import { usePage } from "../../../page.ts";
import { Block, Shape } from "../../../states/skeleton.tsx";
import { TileError, TileRestricted } from "../../../states/tile-states.tsx";
import { useCardRequests } from "./card-requests.ts";
import { ComponentFrame, type FrameHandlers } from "./component-frame.tsx";
import { useCustomCards } from "./context.ts";
import type { Offer } from "./messages.ts";
import { offerDownload } from "./offer.ts";
import { dataOf, inputsOf, resultsOf, sentNow, type Sent } from "./sent.ts";
import { checkedInput, useBurst } from "./set-input.ts";
import { useKept } from "../../../data/use-kept.ts";
import { useNear } from "./use-near.ts";
import { useWording } from "../../../wording/level.tsx";
import { CUSTOM_APP } from "../../../wording/custom-app.ts";

/** How long the code may take to draw data it has been given, while the page shows. */
const DRAW_LIMIT_MS = 20_000;
const NEVER_DREW = `It didn’t finish drawing within ${String(DRAW_LIMIT_MS / 1000)} seconds.`;
const NO_FRAME = "Open the app in Dipper to see this component.";

/** The draft's text of the app's own files that draw the card, which changes when they do. */
function codeKey(code: DraftView["code"], component: CustomComponent): string {
  const own = custom.folderOf(component);
  if (own === undefined) {
    return "";
  }
  const folder = `components/${own}/`;
  return JSON.stringify(
    (code ?? []).flatMap(({ path, after }) => (path.startsWith(folder) ? [[path, after]] : [])),
  );
}

/** The compiled code, asked for again when the draft on the page changes it, and on each reload. */
function useBundle(
  component: CustomComponent,
  near: boolean,
  reloads: number,
): Load<ComponentBundle> {
  const { app, api } = usePage();
  const { code } = useCustomCards();
  const { bundleComponent } = api;
  const { id, source } = component;
  // The server compiles whatever the app holds now, so new code or another entry asks again.
  const version = `${String(reloads)}:${source}:${codeKey(code, component)}`;
  const reads = cardReads(app, component);
  const read = useMemo(
    () =>
      near && bundleComponent !== undefined
        ? { version, load: async () => bundleComponent(app.id, id, { reads }) }
        : undefined,
    [near, bundleComponent, app.id, id, version, reads],
  );
  return useKept(useLoad(read?.load));
}

interface Failure {
  readonly message: string;
  readonly heading: "componentBuild" | "componentRuntime";
  /** The page holds an older version of the app than its code is for. */
  readonly moved?: boolean;
}

/** The error on the card. An editor can send it to Dipper to fix. */
function CodeError({
  id,
  title,
  failure: { message, heading },
  onRetry,
}: {
  readonly id: string;
  readonly title: string;
  readonly failure: Failure;
  readonly onRetry: () => void;
}): ReactNode {
  const say = useWording(CUSTOM_APP);
  const { canEdit } = usePage();
  const ask = usePageChat()?.ask;
  return (
    <div
      // Publishing reads these to say which card doesn't draw (core's apps/components/draw.ts).
      data-code-error={message}
      data-code-of={id}
      className="flex h-full flex-col items-center justify-center-safe gap-2 overflow-auto"
    >
      <div>
        <TileError heading={say(heading)} message={message} onRetry={onRetry} />
      </div>
      {canEdit !== true || ask === undefined ? null : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-export-hidden
          onClick={() => {
            const failed = heading === "componentBuild" ? "build" : "runtime";
            ask(errorMessage({ title, component: id, failed, message }));
          }}
        >
          <MessageCircleIcon aria-hidden="true" /> Send to Dipper
        </Button>
      )}
    </div>
  );
}

/** Fails the card when the code has its data and hasn't drawn it after the limit. */
function useDrawLimit(waiting: boolean, onLate: () => void): void {
  useEffect(() => {
    if (!waiting) {
      return undefined;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A tab in the background doesn't draw, so its time doesn't count.
    const start = (): void => {
      clearTimeout(timer);
      if (!document.hidden) {
        timer = setTimeout(onLate, DRAW_LIMIT_MS);
      }
    };
    start();
    document.addEventListener("visibilitychange", start);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", start);
    };
  }, [waiting, onLate]);
}

/** What the code last said, for the code and the reload it is about. */
interface Ran {
  readonly of: string;
  /** Whether it has drawn the last results it was sent, and whether it ever drew. */
  readonly drawn: boolean;
  readonly seen: boolean;
  readonly error?: string | undefined;
  readonly offer: Offer | null;
}

const NOTHING = { drawn: false, seen: false, offer: null } as const;

/** What the frame reports, forgotten when other code or a reload takes its place. */
function useRan(hash: string | undefined, reloads: number) {
  const of = `${hash ?? ""}:${String(reloads)}`;
  const [ran, setRan] = useState<Ran>({ of, ...NOTHING });
  const change = useCallback(
    (next: Partial<Ran>) => {
      setRan((last) => {
        const now: Partial<Ran> = last.of === of ? last : {};
        // The first error is the cause. Later ones often only follow from it.
        return { ...NOTHING, ...now, ...next, error: now.error ?? next.error, of };
      });
    },
    [of],
  );
  const current: Ran = ran.of === of ? ran : { of, ...NOTHING };
  return { of, ran: current, change };
}

/** What the frame draws: the current inputs, with the last results while newer ones load. */
function useSent(component: CustomComponent, bundle: Load<ComponentBundle>, held: Inputs) {
  const { app, inputs, slotMap, datasets } = usePage();
  const data = useMemo(() => dataOf(component, datasets), [component, datasets]);
  const declared = bundle.state === "loaded" ? bundle.value.options : undefined;
  const results = useMemo(
    () => (data.state === "loaded" ? resultsOf(component, data.value) : undefined),
    [component, data],
  );
  const [last, setLast] = useState<Sent>();
  const sent =
    declared === undefined || data.state === "failed"
      ? last
      : sentNow({ component, declared, results, held, app, inputs, slotMap }, last);
  if (sent !== last) {
    setLast(sent);
  }
  return { data, sent };
}

function codeFailure(bundle: Load<ComponentBundle>, { error }: Ran): Failure | undefined {
  if (bundle.state === "failed") {
    return {
      message: bundle.message,
      heading: "componentBuild",
      moved: bundle.code === "conflict",
    };
  }
  return error === undefined ? undefined : { message: error, heading: "componentRuntime" };
}

/** The app was published again since the page opened, with other data for this card. */
function Moved({ message }: { readonly message: string }): ReactNode {
  return (
    <div className="flex h-full flex-col items-center justify-center-safe gap-2 overflow-auto text-center">
      <p className="text-label font-medium">This app was updated.</p>
      <p className="text-caption text-fg-3">{message}</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          window.location.reload();
        }}
      >
        Reload
      </Button>
    </div>
  );
}

/** The states Dipper draws over the frame, or undefined when only the code shows. */
function Over({
  component,
  data,
  failure,
  waiting,
  onRetry,
}: {
  readonly component: CustomComponent;
  readonly data: Load<unknown>;
  readonly failure: Failure | undefined;
  readonly waiting: boolean;
  readonly onRetry: () => void;
}): ReactNode {
  if (data.state === "failed") {
    return data.code === "restricted" ? (
      <TileRestricted />
    ) : (
      <TileError message={data.message} onRetry={data.retry} />
    );
  }
  if (failure !== undefined) {
    if (failure.moved === true) {
      return <Moved message={failure.message} />;
    }
    const { id, title = id } = component;
    return <CodeError id={id} title={title} failure={failure} onRetry={onRetry} />;
  }
  return waiting ? (
    <Shape className="h-full">
      <Block className="h-full" />
    </Shape>
  ) : null;
}

function useCapturing(): boolean {
  const search = new URLSearchParams(useSearch());
  return ["summaryCached", "summaryCapture"].some((name) => search.get(name) === "1");
}

/** The code's bundle, its data, what it has said, and what the page does with that. */
function useCode(component: CustomComponent, near: boolean, onRequest: FrameHandlers["onRequest"]) {
  const page = usePage();
  const { chart } = useCustomCards();
  const { held, newest, set } = useBurst();
  const [reloads, setReloads] = useState(0);
  const reload = useCallback(() => {
    setReloads((count) => count + 1);
  }, []);
  const bundle = useBundle(component, near, reloads);
  const { of, ran, change } = useRan(
    bundle.state === "loaded" ? bundle.value.hash : undefined,
    reloads,
  );
  const { data, sent } = useSent(component, bundle, held);
  const failure = codeFailure(bundle, ran);
  const stopped = data.state === "failed" || failure !== undefined;
  const onLate = useCallback(() => {
    change({ error: NEVER_DREW });
  }, [change]);
  useDrawLimit(sent !== undefined && !ran.drawn && !stopped, onLate);
  useReloadOn(sent, ran.error, reload);
  const handlers: FrameHandlers = {
    onDrawn: (drawn) => {
      change(drawn ? { drawn, seen: true } : { drawn });
    },
    onError: (message) => {
      change({ error: message });
    },
    onOffer: (offer) => {
      change({ offer });
    },
    onSetInput: (name, value) => {
      const checked = checkedInput(page, component, name, value);
      if ("problem" in checked) {
        return checked.problem;
      }
      const now = inputsOf(page.app, component, { ...page.inputs, ...newest() });
      if (!Value.Equal(now[name], checked.value)) {
        set(name, checked.value);
      }
      return undefined;
    },
    onRequest,
  };
  const settled = stopped || (data.state === "loaded" && ran.drawn);
  return { of, ran, bundle, data, sent, chart, failure, stopped, settled, handlers, reload };
}

/** Starts code that failed again when it has new results or settings, which it may draw. */
function useReloadOn(sent: Sent | undefined, error: string | undefined, reload: () => void): void {
  const onSent = useEffectEvent(() => {
    if (error !== undefined && sent?.loading !== true) {
      reload();
    }
  });
  useEffect(() => {
    onSent();
  }, [sent]);
}

export function CustomView({ component }: { readonly component: CustomComponent }): ReactNode {
  const { id, title, dataset, also } = component;
  const { app, api, changed } = usePage();
  const { answer } = useCustomCards();
  const unavailable = api.bundleComponent === undefined;
  const capturing = useCapturing();
  const [box, near] = useNear(capturing);
  const requests = useCardRequests(component, capturing);
  const code = useCode(component, near, requests.answer);
  const { bundle, data, ran, stopped } = code;
  useReportDrawn(id, unavailable || code.settled);
  const offer = !stopped && data.state === "loaded" ? ran.offer : null;
  const revision = bundle.state === "loaded" ? bundle.value.hash : undefined;
  const shown = useMemo(
    () =>
      revision === undefined
        ? undefined
        : offerDownload(offer, {
            ...(answer ?? { app: app.id, component: id, draft: changed !== undefined }),
            revision,
          }),
    [offer, answer, app.id, id, changed, revision],
  );
  return (
    <Frame id={id} title={title} dataset={dataset} also={also} custom={{ shown }}>
      <div ref={box} data-custom-component={id} className="relative size-full overflow-hidden">
        {/* Code that failed is taken off the page, so it can't slow the other cards. */}
        {bundle.state === "loaded" && code.failure === undefined ? (
          <ComponentFrame
            key={code.of}
            url={bundle.value.frameUrl}
            title={title ?? id}
            sent={code.sent}
            chart={code.chart}
            hidden={stopped || !ran.seen}
            dimmed={data.state === "loading"}
            handlers={code.handlers}
          />
        ) : null}
        {unavailable ? (
          <p className="text-label text-fg-2">{NO_FRAME}</p>
        ) : (
          <Over
            component={component}
            data={data}
            failure={code.failure}
            waiting={!ran.seen}
            onRetry={code.reload}
          />
        )}
        <ActionApprovalDialog preview={requests.asked} onDecision={requests.decide} />
      </div>
    </Frame>
  );
}
