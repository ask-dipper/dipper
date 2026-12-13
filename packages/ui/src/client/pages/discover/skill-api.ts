import {
  SkillDetail,
  ItemKey,
  type CreateSkill,
  type EditSkill,
  type CopySkill,
  type SwitchSkill,
  type ReviewSkill,
  type Versioned,
  type ShareItem,
} from "@dipper/core/browser";
import { run } from "../../api.ts";

export const skillApi = {
  get: async (id: string, signal?: AbortSignal): Promise<SkillDetail> =>
    run("skill.inspect", { id }, SkillDetail, signal),
  create: async (input: CreateSkill): Promise<SkillDetail> =>
    run("skill.create", input, SkillDetail),
  copy: async (input: CopySkill): Promise<SkillDetail> => run("skill.copy", input, SkillDetail),
  share: async (input: ShareItem): Promise<SkillDetail> => run("skill.share", input, SkillDetail),
  edit: async (input: EditSkill): Promise<SkillDetail> => run("skill.edit", input, SkillDetail),
  toggle: async (input: SwitchSkill): Promise<SkillDetail> =>
    run("skill.switch", input, SkillDetail),
  request: async (input: Versioned): Promise<SkillDetail> =>
    run("skill.request", input, SkillDetail),
  withdraw: async (input: Versioned): Promise<SkillDetail> =>
    run("skill.withdraw", input, SkillDetail),
  review: async (input: ReviewSkill): Promise<void> => {
    await run("skill.review", input, ItemKey);
  },
  remove: async (input: Versioned): Promise<void> => {
    await run("skill.delete", input, ItemKey);
  },
};
export function selection({ id, version }: Versioned): Versioned {
  return { id, version };
}
