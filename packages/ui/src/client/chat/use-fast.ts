import { useCallback, useMemo, type Dispatch } from "react";
import { useLoad } from "../data/load.ts";
import type { ChatApi } from "./chat-api.ts";
import type { ChatAction, ChatView } from "./state.ts";
import { useConversationSetting } from "./use-setting.ts";

export interface FastControl {
  readonly on: boolean;
  readonly disabled: boolean;
  readonly toggle: () => void;
}

const fastAction = (conversation: string | undefined, fast: boolean): ChatAction => ({
  type: "fast",
  conversation,
  fast,
});

export function useFast(
  api: ChatApi,
  view: ChatView,
  dispatch: Dispatch<ChatAction>,
  onSaved?: (conversation: string) => void,
): FastControl | undefined {
  const available = useLoad(api.canUseFast);
  const { conversation, fast, starting } = view;
  const { saving, apply } = useConversationSetting({
    view,
    dispatch,
    actionOf: fastAction,
    save: api.setFast,
    label: "Fast mode",
    onSaved,
  });
  const toggle = useCallback(() => {
    apply(fast !== true);
  }, [apply, fast]);
  const visible =
    conversation === undefined
      ? available.state === "loaded" && available.value
      : fast !== undefined;
  return useMemo(
    () =>
      visible ? { on: fast === true, disabled: saving || starting === true, toggle } : undefined,
    [visible, fast, saving, starting, toggle],
  );
}
