// Async mutation handlers for switching, copying, publishing, and removing skills.
import type { SkillDetail, SkillSummary } from "@dipper/core/browser";
import { useCallback, type RefObject } from "react";
import type { ShowToast } from "../../components/toast.tsx";
import { errorMessage } from "../../data/load.ts";
import { preparePersonalCopy, type ScopeFilter, type SkillsApi } from "./skills-model.ts";

export interface SkillActionDeps {
  readonly api: SkillsApi;
  readonly allSkills: readonly SkillSummary[];
  readonly orderedSkills: readonly SkillSummary[];
  readonly changeList: (fn: (prev: SkillSummary[]) => SkillSummary[]) => void;
  readonly listRef: RefObject<HTMLElement | null>;
  readonly showToast: ShowToast;
  readonly setBusy: (busy: boolean) => void;
  readonly setScope: (scope: ScopeFilter) => void;
  readonly setPinnedOffName: (fn: (prev: string | undefined) => string | undefined) => void;
  readonly setSelectedName: (name: string | undefined) => void;
  readonly setNarrowOpen: (open: boolean) => void;
  readonly bumpDetail: () => void;
}

function focusSkillButton(listRef: RefObject<HTMLElement | null>, name: string): void {
  listRef.current?.querySelector<HTMLButtonElement>(`[data-skill="${CSS.escape(name)}"]`)?.focus();
}

function toggleMessage(skill: SkillSummary, nextEnabled: boolean): string {
  if (nextEnabled) {
    return `Turned /${skill.name} back on.`;
  }
  return skill.kind === "personal"
    ? `Switched off /${skill.name}.`
    : `Switched off /${skill.name} for the workspace.`;
}

function applyToggle(prev: SkillSummary[], name: string, nextEnabled: boolean): SkillSummary[] {
  return prev.map((item) => {
    if (item.name !== name) {
      return item;
    }
    const { off: _dropped, ...rest } = item;
    return nextEnabled ? rest : { ...rest, off: true };
  });
}

function useToggleAction(deps: SkillActionDeps) {
  const { api, changeList, setBusy, setPinnedOffName, showToast } = deps;
  return useCallback(
    async (skill: SkillSummary): Promise<void> => {
      const nextEnabled = skill.off === true;
      setBusy(true);
      try {
        await api.switchSkill(skill.name, nextEnabled);
        changeList((prev) => applyToggle(prev, skill.name, nextEnabled));
        setPinnedOffName(() => (nextEnabled ? undefined : skill.name));
        showToast(toggleMessage(skill, nextEnabled), { success: true });
      } catch (error) {
        showToast(`Couldn’t update /${skill.name}. ${errorMessage(error)}`);
      } finally {
        setBusy(false);
      }
    },
    [api, changeList, setBusy, setPinnedOffName, showToast],
  );
}

function useCopyAction(deps: SkillActionDeps) {
  const { api, allSkills, changeList, setBusy, setScope, setSelectedName, showToast } = deps;
  return useCallback(
    async (detail: SkillDetail): Promise<void> => {
      const sourceText = detail.saved?.text ?? detail.instructions;
      const existing = new Set(allSkills.map((s) => s.name));
      const { name, text } = preparePersonalCopy(detail.name, sourceText, existing);
      setBusy(true);
      try {
        await api.saveSkill({ name, text });
        const refreshed = await api.listSkills({ include_off: true });
        changeList(() => refreshed);
        setSelectedName(name);
        setScope("all");
        showToast(`Saved personal copy /${name}.`, { success: true });
      } catch (error) {
        showToast(`Couldn’t copy /${detail.name}. ${errorMessage(error)}`);
      } finally {
        setBusy(false);
      }
    },
    [api, allSkills, changeList, setBusy, setScope, setSelectedName, showToast],
  );
}

function usePublishAction(deps: SkillActionDeps) {
  const { api, bumpDetail, changeList, setBusy, showToast } = deps;
  return useCallback(
    async (detail: SkillDetail): Promise<void> => {
      const text = detail.saved?.text ?? detail.instructions;
      setBusy(true);
      try {
        await api.publishSkill(detail.name, text);
        const refreshed = await api.listSkills({ include_off: true });
        changeList(() => refreshed);
        bumpDetail();
        showToast(`Published /${detail.name} to Workspace skills.`, { success: true });
      } catch (error) {
        showToast(`Couldn’t publish /${detail.name}. ${errorMessage(error)}`);
      } finally {
        setBusy(false);
      }
    },
    [api, bumpDetail, changeList, setBusy, showToast],
  );
}

function useRemoveAction(deps: SkillActionDeps) {
  const {
    api,
    changeList,
    listRef,
    orderedSkills,
    setBusy,
    setNarrowOpen,
    setPinnedOffName,
    setSelectedName,
    showToast,
  } = deps;
  return useCallback(
    async (skill: SkillSummary): Promise<void> => {
      const idx = orderedSkills.findIndex((s) => s.name === skill.name);
      const fallback = orderedSkills[idx + 1] ?? orderedSkills[idx - 1];
      setBusy(true);
      try {
        await api.removeSkill(skill.name);
        changeList((prev) => prev.filter((item) => item.name !== skill.name));
        setNarrowOpen(false);
        setPinnedOffName((prev) => (prev === skill.name ? undefined : prev));
        setSelectedName(fallback?.name);
        showToast(`Removed /${skill.name}.`, { success: true });
        if (fallback !== undefined) {
          queueMicrotask(() => {
            focusSkillButton(listRef, fallback.name);
          });
        }
      } catch (error) {
        showToast(`Couldn’t remove /${skill.name}. ${errorMessage(error)}`);
      } finally {
        setBusy(false);
      }
    },
    [
      api,
      changeList,
      listRef,
      orderedSkills,
      setBusy,
      setNarrowOpen,
      setPinnedOffName,
      setSelectedName,
      showToast,
    ],
  );
}

export interface SkillActions {
  readonly onToggleOff: (skill: SkillSummary) => Promise<void>;
  readonly onCopy: (detail: SkillDetail) => Promise<void>;
  readonly onPublish: (detail: SkillDetail) => Promise<void>;
  readonly onRemove: (skill: SkillSummary) => Promise<void>;
}

export function useSkillActions(deps: SkillActionDeps): SkillActions {
  return {
    onToggleOff: useToggleAction(deps),
    onCopy: useCopyAction(deps),
    onPublish: usePublishAction(deps),
    onRemove: useRemoveAction(deps),
  };
}
