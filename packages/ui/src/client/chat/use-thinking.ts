import { useCallback, useMemo, type Dispatch } from "react";
import { useLoad } from "../data/load.ts";
import type { ChatApi } from "./chat-api.ts";
import type { ChatAction, ChatView } from "./state.ts";
import { useConversationSetting } from "./use-setting.ts";
import type { ThinkingLevel, ThinkingOptions } from "@dipper/agent/browser";

export interface ThinkingControl {
  readonly level: ThinkingLevel;
  readonly levels: readonly ThinkingLevel[];
  readonly disabled: boolean;
  readonly select: (level: ThinkingLevel) => void;
}

const thinkingAction = (conversation: string | undefined, thinking: ThinkingLevel): ChatAction => ({
  type: "thinking",
  conversation,
  thinking,
});

function newChatThinking(
  view: ChatView,
  defaults: ThinkingOptions | undefined,
): { readonly level: ThinkingLevel; readonly levels: readonly ThinkingLevel[] } | undefined {
  if (defaults === undefined || defaults.levels.length <= 1) {
    return undefined;
  }
  return { level: view.thinking ?? defaults.default, levels: defaults.levels };
}

function openChatThinking(
  view: ChatView,
  defaults: ThinkingOptions | undefined,
): { readonly level: ThinkingLevel; readonly levels: readonly ThinkingLevel[] } | undefined {
  const fallback = view.starting === true ? defaults : undefined;
  const levels = view.thinkingLevels ?? fallback?.levels;
  const level = view.thinking ?? fallback?.default;
  if (levels === undefined || levels.length <= 1 || level === undefined) {
    return undefined;
  }
  return { level, levels };
}

function activeThinking(
  view: ChatView,
  defaults: ThinkingOptions | undefined,
): { readonly level: ThinkingLevel; readonly levels: readonly ThinkingLevel[] } | undefined {
  return view.conversation === undefined
    ? newChatThinking(view, defaults)
    : openChatThinking(view, defaults);
}

export function useThinking(
  api: ChatApi,
  view: ChatView,
  dispatch: Dispatch<ChatAction>,
  onSaved?: (conversation: string) => void,
): ThinkingControl | undefined {
  const available = useLoad(api.thinking);
  const defaults = available.state === "loaded" ? available.value : undefined;
  const active = activeThinking(view, defaults);
  const currentLevel = active?.level;
  const { saving, apply } = useConversationSetting({
    view,
    dispatch,
    actionOf: thinkingAction,
    save: api.setThinking,
    label: "thinking level",
    onSaved,
  });
  const select = useCallback(
    (next: ThinkingLevel) => {
      if (next !== currentLevel) {
        apply(next);
      }
    },
    [apply, currentLevel],
  );
  return useMemo(
    () =>
      active === undefined
        ? undefined
        : {
            level: active.level,
            levels: active.levels,
            disabled: saving || view.starting === true,
            select,
          },
    [active, saving, view.starting, select],
  );
}
