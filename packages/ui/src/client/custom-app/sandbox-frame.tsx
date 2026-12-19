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
  readonly className?: string | undefined;
}

interface PendingAction {
  readonly preview: CustomActionPreview;
  readonly resolve: (approved: boolean) => void;
}

function useBridgeListener(options: {
  readonly frameRef: React.RefObject<HTMLIFrameElement | null>;
  readonly appId: string;
  readonly isDraft: boolean;
  readonly api: BridgeApi;
  readonly onNavigate: (path: string) => void;
  readonly onRuntimeError: (message: string) => void;
  readonly onConfirmAction: (preview: CustomActionPreview) => Promise<boolean>;
}): void {
  const { frameRef, appId, isDraft, api, onNavigate, onRuntimeError, onConfirmAction } = options;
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
      void dispatchBridgeCall({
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
  }, [frameRef, appId, isDraft, api, onNavigate, onRuntimeError, onConfirmAction]);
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

function SandboxFrameInner({
  appId,
  title,
  isDraft,
  api,
  onNavigate = navigate,
  className,
}: Omit<SandboxFrameProps, "versionKey">): ReactNode {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [runtimeError, setRuntimeError] = useState<string>();
  const action = useActionConfirmation();
  const load = useLoad(
    useCallback(async () => api.bundleCustomApp(appId, isDraft), [api, appId, isDraft]),
  );
  useBridgeListener({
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
      <div className="p-6">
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
      {runtimeError === undefined ? null : (
        <div role="alert" className="border-b bg-warning-bg px-4 py-2 text-[13px] text-foreground">
          Custom app error: {runtimeError}
        </div>
      )}
      <iframe
        ref={frameRef}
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
