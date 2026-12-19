// Sandboxed iframe host for a custom app (concept/custom-apps.md): mounts a strict-CSP HTML
// bundle inside <iframe sandbox="allow-scripts"> and mediates @dipper/app-sdk postMessage calls.
import type { CustomActionPreview } from "@dipper/core/browser";
import { Value } from "typebox/value";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { Api } from "../api.ts";
import { useLoad } from "../data/load.ts";
import { navigate } from "../navigation/router.tsx";
import { LOADING_BLOCK } from "../states/skeleton.tsx";
import { CardError } from "../states/tile-states.tsx";
import { ActionApprovalDialog } from "./action-approval-dialog.tsx";
import { dispatchBridgeCall, SandboxErrorEvent, SandboxRequest, type BridgeApi } from "./bridge.ts";

export type SandboxApi = BridgeApi & Pick<Api, "bundleCustomApp">;

export interface SandboxFrameProps {
  readonly appId: string;
  readonly title: string;
  readonly isDraft: boolean;
  /** Changes whenever the draft version advances so the sandbox recompiles and remounts cleanly. */
  readonly versionKey?: string | undefined;
  readonly api: SandboxApi;
  readonly onNavigate?: ((path: string) => void) | undefined;
  readonly capture?: boolean;
  readonly className?: string | undefined;
}

interface PendingAction {
  readonly preview: CustomActionPreview;
  readonly resolve: (approved: boolean) => void;
}

/** Wait for the frame and its initial SDK reads, including reads chained off earlier results. */
function useCapture(capture: boolean) {
  // Even a read that starts and ends in the same React batch resets the quiet period.
  const [reads, setReads] = useState({ pending: 0 });
  const [loaded, setLoaded] = useState(false);
  const [ready, setReady] = useState(false);
  const dispatch = useCallback<typeof dispatchBridgeCall>(async (call) => {
    setReady(false);
    setReads(({ pending }) => ({ pending: pending + 1 }));
    try {
      return await dispatchBridgeCall({ ...call, capture: true });
    } finally {
      setReads(({ pending }) => ({ pending: pending - 1 }));
    }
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
  };
}

interface ListenerOptions {
  readonly dispatch: typeof dispatchBridgeCall;
  readonly frameRef: React.RefObject<HTMLIFrameElement | null>;
  readonly appId: string;
  readonly isDraft: boolean;
  readonly api: BridgeApi;
  readonly onNavigate: (path: string) => void;
  readonly onRuntimeError: (message: string) => void;
  readonly onConfirmAction: (preview: CustomActionPreview) => Promise<boolean>;
}

function useBridgeListener(options: ListenerOptions): void {
  const { dispatch, frameRef, appId, isDraft, api, onNavigate, onRuntimeError, onConfirmAction } =
    options;
  useEffect(() => {
    const controller = new AbortController();
    const onMessage = (event: MessageEvent<unknown>): void => {
      const target = frameRef.current?.contentWindow;
      if (target === undefined || target === null || event.source !== target) {
        return;
      }
      // Sandboxed iframes without allow-same-origin always have the opaque "null" origin.
      if (event.origin !== "null") {
        return;
      }
      if (Value.Check(SandboxErrorEvent, event.data)) {
        onRuntimeError(event.data.message);
        return;
      }
      if (!Value.Check(SandboxRequest, event.data)) {
        return;
      }
      const request = event.data;
      void dispatch({
        request,
        appId,
        isDraft,
        api,
        onNavigate,
        signal: controller.signal,
        onConfirmAction,
      }).then((response) => {
        if (frameRef.current?.contentWindow === target) {
          target.postMessage(response, "*");
        }
      });
    };
    window.addEventListener("message", onMessage);
    return () => {
      controller.abort();
      window.removeEventListener("message", onMessage);
    };
  }, [dispatch, frameRef, appId, isDraft, api, onNavigate, onRuntimeError, onConfirmAction]);
}

function postTheme(frame: HTMLIFrameElement | null): void {
  const target = frame?.contentWindow;
  if (target === undefined || target === null) {
    return;
  }
  const html = document.documentElement;
  target.postMessage(
    {
      type: "dipper:theme",
      dark: html.classList.contains("dark"),
      accent: html.getAttribute("data-accent"),
    },
    "*",
  );
}

function useThemeSync(
  frameRef: React.RefObject<HTMLIFrameElement | null>,
  onCaptureLoad: (() => void) | undefined,
): () => void {
  useEffect(() => {
    const observer = new MutationObserver(() => {
      postTheme(frameRef.current);
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-accent"],
    });
    return () => {
      observer.disconnect();
    };
  }, [frameRef]);
  return useCallback(() => {
    postTheme(frameRef.current);
    onCaptureLoad?.();
  }, [frameRef, onCaptureLoad]);
}

function useActionConfirmation(): {
  readonly preview: CustomActionPreview | null;
  readonly confirm: (preview: CustomActionPreview) => Promise<boolean>;
  readonly finish: (approved: boolean) => void;
} {
  const [pending, setPending] = useState<PendingAction | null>(null);
  const pendingRef = useRef<PendingAction | null>(null);
  const confirm = useCallback(async (preview: CustomActionPreview): Promise<boolean> => {
    if (pendingRef.current !== null) {
      throw new Error("Another action confirmation is already open.");
    }
    return new Promise<boolean>((resolve) => {
      const next: PendingAction = { preview, resolve };
      pendingRef.current = next;
      setPending(next);
    });
  }, []);
  const finish = useCallback((approved: boolean): void => {
    const current = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    current?.resolve(approved);
  }, []);
  useEffect(
    () => () => {
      pendingRef.current?.resolve(false);
      pendingRef.current = null;
    },
    [],
  );
  return { preview: pending?.preview ?? null, confirm, finish };
}

function SandboxLoading(): ReactNode {
  return (
    <div className="flex size-full flex-col gap-4 p-6">
      <div aria-hidden="true" className={cn(LOADING_BLOCK, "h-12 w-64 rounded-control")} />
      <div aria-hidden="true" className={cn(LOADING_BLOCK, "min-h-64 flex-1 rounded-card")} />
    </div>
  );
}

function FrameError({ message }: { readonly message: string }): ReactNode {
  return (
    <div role="alert" className="border-b bg-warning-bg px-4 py-2 text-[13px] text-foreground">
      Custom app error: {message}
    </div>
  );
}

function SandboxFrameInner({
  appId,
  title,
  isDraft,
  api,
  onNavigate = navigate,
  className,
  capture = false,
}: Omit<SandboxFrameProps, "versionKey">): ReactNode {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [runtimeError, setRuntimeError] = useState<string>();
  const action = useActionConfirmation();
  const load = useLoad(
    useCallback(async () => api.bundleCustomApp(appId, isDraft), [api, appId, isDraft]),
  );
  const picture = useCapture(capture);
  const onFrameLoad = useThemeSync(frameRef, picture.onLoad);
  useBridgeListener({
    dispatch: picture.dispatch,
    frameRef,
    appId,
    isDraft,
    api,
    onNavigate,
    onRuntimeError: setRuntimeError,
    onConfirmAction: action.confirm,
  });

  if (load.state === "loading") {
    return <SandboxLoading />;
  }
  if (load.state === "failed") {
    return (
      <div data-ready={capture ? "" : undefined} className="p-6">
        <CardError
          message={load.message}
          onRetry={load.retry}
          heading="Couldn’t build the custom app."
        />
      </div>
    );
  }
  const { frameUrl } = load.value;
  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", className)}>
      {runtimeError === undefined ? null : <FrameError message={runtimeError} />}
      <iframe
        ref={frameRef}
        onLoad={onFrameLoad}
        data-ready={picture.ready}
        key={load.value.hash}
        title={title}
        sandbox="allow-scripts"
        {...(frameUrl === undefined ? { srcDoc: load.value.html } : { src: frameUrl })}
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
