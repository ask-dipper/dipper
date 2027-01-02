// Sandboxed iframe host for a custom app (concept/custom-apps.md): mounts a strict-CSP HTML
// bundle inside <iframe sandbox="allow-scripts"> and mediates its @dipper/sdk calls.
import {
  MAX_INTERACTION_READS,
  type InteractionTrace,
  type CustomActionPreview,
} from "@dipper/core/browser";
import { Dipping } from "../states/dipping.tsx";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { Api, BridgeApi } from "../api.ts";
import { useFrameTheme } from "../browser/frame-theme.ts";
import { pressOnPage } from "../browser/sandbox-events.ts";
import { useLoad } from "../data/load.ts";
import { navigate } from "../navigation/router.tsx";
import { ActionApprovalDialog } from "../components/action-approval-dialog.tsx";
import { useActionConfirmation } from "../custom-code/action-confirmation.ts";
import { AppError } from "./app-error.tsx";
import {
  captureRead,
  dispatchBridgeCall,
  type BridgeDispatch,
  type SandboxRequest,
} from "../custom-code/bridge.ts";
import { useFrameMessages } from "../custom-code/frame-messages.ts";

export type SandboxApi = BridgeApi & Pick<Api, "bundleCustomApp">;

export interface SandboxFrameProps {
  readonly appId: string;
  readonly title: string;
  readonly isDraft: boolean;
  /** Changes whenever the draft version advances so the sandbox recompiles and remounts cleanly. */
  readonly versionKey?: string | undefined;
  readonly api: SandboxApi;
  readonly onNavigate?: ((path: string) => void) | undefined;
  /** Escape pressed while the app holds the keyboard, unless the app used it. */
  readonly onEscape?: (() => void) | undefined;
  readonly capture?: boolean;
  /** In a capture, whether the app may save to a copy that is thrown away. */
  readonly scratch?: boolean;
  readonly className?: string | undefined;
}

/** Wait for the frame and its initial SDK reads, including reads chained off earlier results. */
function useCapture(capture: boolean) {
  // Even a read that starts and ends in the same React batch resets the quiet period.
  const [reads, setReads] = useState<{ pending: number; trace: InteractionTrace }>({
    pending: 0,
    trace: { total: 0, reads: [] },
  });
  const [loaded, setLoaded] = useState(false);
  const [ready, setReady] = useState(false);
  const dispatch = useCallback<typeof dispatchBridgeCall>(async (call) => {
    setReady(false);
    setReads(({ pending, trace }) => ({ pending: pending + 1, trace }));
    const response = await dispatchBridgeCall({ ...call, capture: true });
    const entry = captureRead(call.request, response);
    setReads(({ pending, trace }) => ({
      pending: pending - 1,
      trace: {
        total: trace.total + 1,
        reads: [...trace.reads, entry].slice(-MAX_INTERACTION_READS),
      },
    }));
    return response;
  }, []);
  useEffect(() => {
    if (!loaded || reads.pending !== 0) {
      return;
    }
    // Allow the iframe to process the final postMessage, paint and start dependent reads.
    const timer = window.setTimeout(() => {
      setReady(true);
    }, 250);
    return () => {
      window.clearTimeout(timer);
    };
  }, [loaded, reads]);
  return {
    dispatch: capture ? dispatch : dispatchBridgeCall,
    onLoad: capture
      ? () => {
          setLoaded(true);
        }
      : undefined,
    ready: ready ? "" : undefined,
    trace: capture && ready ? JSON.stringify(reads.trace) : undefined,
  };
}

interface AppHost extends Pick<
  BridgeDispatch,
  "appId" | "isDraft" | "api" | "onNavigate" | "scratch"
> {
  readonly dispatch: typeof dispatchBridgeCall;
  readonly capture: boolean;
  readonly onRuntimeError: (message: string) => void;
  readonly onEscape: (() => void) | undefined;
  readonly onConfirmAction: (preview: CustomActionPreview) => Promise<boolean>;
}

/** Does what the app's frame asks, until the app leaves the page. */
function useAppHost(
  frame: React.RefObject<HTMLIFrameElement | null>,
  { dispatch, capture, onRuntimeError, onEscape, ...call }: AppHost,
): void {
  const leaving = useRef<AbortController>(undefined);
  useEffect(
    () => () => {
      leaving.current?.abort();
      leaving.current = undefined;
    },
    [],
  );
  const answer = async (request: SandboxRequest): Promise<void> => {
    const asking = frame.current?.contentWindow;
    leaving.current ??= new AbortController();
    const response = await dispatch({ ...call, request, signal: leaving.current.signal });
    // A reload puts another page in the frame, which never asked.
    if (asking !== null && frame.current?.contentWindow === asking) {
      asking?.postMessage(response, "*");
    }
  };
  useFrameMessages(frame, (message) => {
    if (message.type === "dipper:error") {
      onRuntimeError(message.message);
    } else if (message.type === "dipper:key" && !capture) {
      pressOnPage(message);
    } else if (message.type === "dipper:escape") {
      onEscape?.();
    } else if (message.type === "dipper:request") {
      void answer(message);
    }
  });
}

function useFrameLoad(
  frame: React.RefObject<HTMLIFrameElement | null>,
  onCaptureLoad: (() => void) | undefined,
): () => void {
  const postTheme = useFrameTheme(() => frame.current);
  return () => {
    postTheme();
    onCaptureLoad?.();
  };
}

/** The error the app reported, and a reload that starts its frame again from the top. */
function useRuntimeError() {
  const [message, setMessage] = useState<string>();
  const [reloads, setReloads] = useState(0);
  const reload = useCallback(() => {
    setMessage(undefined);
    setReloads((count) => count + 1);
  }, []);
  return { message, report: setMessage, reloads, reload };
}

function SandboxFrameInner({
  appId,
  title,
  isDraft,
  api,
  onNavigate = navigate,
  onEscape,
  className,
  capture = false,
  scratch = false,
}: Omit<SandboxFrameProps, "versionKey">): ReactNode {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const runtime = useRuntimeError();
  const action = useActionConfirmation();
  const load = useLoad(
    useCallback(async () => api.bundleCustomApp(appId, isDraft), [api, appId, isDraft]),
  );
  const picture = useCapture(capture);
  const onFrameLoad = useFrameLoad(frameRef, picture.onLoad);
  const host = { appId, isDraft, api, onNavigate, onEscape, capture, scratch };
  useAppHost(frameRef, {
    ...host,
    dispatch: picture.dispatch,
    onRuntimeError: runtime.report,
    onConfirmAction: action.confirm,
  });

  if (load.state === "loading") {
    return <Dipping />;
  }
  if (load.state === "failed") {
    return (
      <div data-ready={capture ? "" : undefined} className={cn("flex min-h-0 flex-1", className)}>
        <AppError title={title} kind="build" message={load.message} onRetry={load.retry} />
      </div>
    );
  }
  const { frameUrl } = load.value;
  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", className)}>
      {runtime.message === undefined ? null : (
        <AppError title={title} kind="runtime" message={runtime.message} onRetry={runtime.reload} />
      )}
      <iframe
        ref={frameRef}
        onLoad={onFrameLoad}
        data-ready={picture.ready}
        data-reads={picture.trace}
        key={`${load.value.hash}:${String(runtime.reloads)}`}
        title={title}
        sandbox="allow-scripts"
        {...(frameUrl === undefined ? { srcDoc: load.value.html } : { src: frameUrl })}
        hidden={runtime.message !== undefined}
        className="min-h-0 w-full flex-1 border-0 bg-background"
      />
      <ActionApprovalDialog preview={action.preview} onDecision={action.finish} />
    </div>
  );
}

export function SandboxFrame({ versionKey = "", ...props }: SandboxFrameProps): ReactNode {
  return (
    <SandboxFrameInner key={`${props.appId}:${String(props.isDraft)}:${versionKey}`} {...props} />
  );
}
