// Sandboxed iframe host for a custom app (concept/custom-apps.md): mounts a strict-CSP HTML
// bundle inside <iframe sandbox="allow-scripts"> and mediates @dipper/app-sdk postMessage calls.
import { Value } from "typebox/value";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { Api } from "../api.ts";
import { useLoad } from "../data/load.ts";
import { navigate } from "../navigation/router.tsx";
import { LOADING_BLOCK } from "../states/skeleton.tsx";
import { CardError } from "../states/tile-states.tsx";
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

function useBridgeListener(options: {
  readonly frameRef: React.RefObject<HTMLIFrameElement | null>;
  readonly appId: string;
  readonly isDraft: boolean;
  readonly api: BridgeApi;
  readonly onNavigate: (path: string) => void;
  readonly onRuntimeError: (message: string) => void;
}): void {
  const { frameRef, appId, isDraft, api, onNavigate, onRuntimeError } = options;
  useEffect(() => {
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
      void dispatchBridgeCall({ request, appId, isDraft, api, onNavigate }).then((response) => {
        if (frameRef.current?.contentWindow === target) {
          target.postMessage(response, "*");
        }
      });
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
    };
  }, [frameRef, appId, isDraft, api, onNavigate, onRuntimeError]);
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
  });

  if (load.state === "loading") {
    return (
      <div className="flex size-full flex-col gap-4 p-6">
        <div aria-hidden="true" className={cn(LOADING_BLOCK, "h-12 w-64 rounded-control")} />
        <div aria-hidden="true" className={cn(LOADING_BLOCK, "min-h-64 flex-1 rounded-card")} />
      </div>
    );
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
        srcDoc={load.value.html}
        className="min-h-0 w-full flex-1 border-0 bg-background"
      />
    </div>
  );
}

export function SandboxFrame({ versionKey = "", ...props }: SandboxFrameProps): ReactNode {
  return (
    <SandboxFrameInner key={`${props.appId}:${String(props.isDraft)}:${versionKey}`} {...props} />
  );
}
