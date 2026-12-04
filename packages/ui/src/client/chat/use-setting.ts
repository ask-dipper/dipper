import { useCallback, useRef, useState, type Dispatch } from "react";
import { errorMessage } from "../data/load.ts";
import type { ChatAction, ChatView } from "./state.ts";

interface SettingOptions<T> {
  readonly view: Pick<ChatView, "conversation" | "starting">;
  readonly dispatch: Dispatch<ChatAction>;
  readonly actionOf: (conversation: string | undefined, value: T) => ChatAction;
  readonly save: (conversation: string, value: T) => Promise<void>;
  readonly label: string;
  readonly onSaved?: ((conversation: string) => void) | undefined;
}

/**
 * Updates a per-conversation setting: locally before a conversation starts, or via a guarded
 * server call once one is open.
 */
export function useConversationSetting<T>({
  view,
  dispatch,
  actionOf,
  save,
  label,
  onSaved,
}: SettingOptions<T>): { readonly saving: boolean; readonly apply: (value: T) => void } {
  const { conversation, starting } = view;
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const apply = useCallback(
    (next: T) => {
      if (pending.current || starting === true) {
        return;
      }
      const saved = (): void => {
        dispatch(actionOf(conversation, next));
        if (conversation !== undefined) {
          onSaved?.(conversation);
        }
      };
      if (conversation === undefined) {
        saved();
        return;
      }
      pending.current = true;
      setSaving(true);
      void save(conversation, next)
        .then(saved, (error: unknown) => {
          dispatch({
            type: "failed",
            conversation,
            message: `Couldn't change ${label}. ${errorMessage(error)}`,
            operation: "setting",
          });
        })
        .finally(() => {
          pending.current = false;
          setSaving(false);
        });
    },
    [conversation, starting, dispatch, actionOf, save, label, onSaved],
  );
  return { saving, apply };
}
