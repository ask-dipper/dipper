// What a card's code asks Dipper for besides its props (concept/custom-components.md#what-a-card-may-do).
// The frame is untrusted, so the page answers only what the card's own `capabilities` name, before
// Dipper's commands check the app and the person.
import type { CardCapabilities, CustomActionPreview, CustomComponent } from "@dipper/core/browser";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { useEffect, useRef } from "react";
import { useActionConfirmation } from "../../../custom-code/action-confirmation.ts";
import {
  canBridge,
  dispatchBridgeCall,
  type BridgeResponse,
  type SandboxRequest,
} from "../../../custom-code/bridge.ts";
import { usePage } from "../../../page.ts";

const Named = Type.Object({
  table: Type.Optional(Type.String()),
  name: Type.Optional(Type.String()),
  command: Type.Optional(Type.String()),
});

type Named = Static<typeof Named>;

const NO_HOST = "Open the app in Dipper to use this.";

/** The capability a call needs: the one of its name, for a call that names a table or the like. */
interface Need {
  readonly name: (named: Named) => string | undefined;
  readonly among: (capabilities: CardCapabilities) => readonly string[] | undefined;
}

const PREFERENCES: Need = {
  name: () => "preferences",
  among: ({ preferences }) => (preferences === true ? ["preferences"] : []),
};
const TABLE: Need = { name: ({ table }) => table, among: ({ tables }) => tables };

const NEEDS = new Map<string, Need>([
  ["preferences.get", PREFERENCES],
  ["preferences.set", PREFERENCES],
  ["tables.find", TABLE],
  ["tables.page", TABLE],
  ["tables.insert", TABLE],
  ["tables.update", TABLE],
  ["tables.delete", TABLE],
  ["function", { name: ({ name }) => name, among: ({ functions }) => functions }],
  ["actions.request", { name: ({ command }) => command, among: ({ actions }) => actions }],
]);

/** Why the card's code may not make this request, or undefined when its capabilities name it. */
export function refusal(
  { id, capabilities }: Pick<CustomComponent, "id" | "capabilities">,
  { method, payload }: Pick<SandboxRequest, "method" | "payload">,
): string | undefined {
  if (capabilities === undefined) {
    return `Component ${id} has no capabilities, so it can only draw.`;
  }
  if (method === "user.current") {
    return undefined;
  }
  const need = NEEDS.get(method);
  if (need === undefined) {
    return `A component can't call ${method}. It reads its data from its props.`;
  }
  const name = need.name(Value.Check(Named, payload) ? payload : {}) ?? "";
  return need.among(capabilities)?.includes(name) === true
    ? undefined
    : `Component ${id} doesn't have ${name === "" ? "that" : name} in its capabilities.`;
}

interface CardRequests {
  readonly answer: (request: SandboxRequest) => Promise<BridgeResponse>;
  /** The action the person is asked to approve, if any, and their answer. */
  readonly asked: CustomActionPreview | null;
  readonly decide: (approved: boolean) => void;
}

/** Answers the card's code. A picture of the page only reads, so taking one never changes a thing. */
export function useCardRequests(component: CustomComponent, capture: boolean): CardRequests {
  const { app, api, changed } = usePage();
  const { preview, confirm, finish } = useActionConfirmation();
  const stop = useRef<AbortController>(undefined);
  useEffect(
    () => () => {
      stop.current?.abort();
      stop.current = undefined;
    },
    [],
  );
  const answer = async (request: SandboxRequest): Promise<BridgeResponse> => {
    const bridge = api.bridge ?? api;
    const refused = refusal(component, request);
    if (refused !== undefined || !canBridge(bridge)) {
      return { type: "dipper:response", id: request.id, ok: false, error: refused ?? NO_HOST };
    }
    stop.current ??= new AbortController();
    return dispatchBridgeCall({
      request,
      capture,
      appId: app.id,
      isDraft: changed !== undefined,
      api: bridge,
      // `refusal` turns navigate away, so nothing calls this.
      onNavigate: () => undefined,
      signal: stop.current.signal,
      onConfirmAction: confirm,
    });
  };
  return { answer, asked: preview, decide: finish };
}
