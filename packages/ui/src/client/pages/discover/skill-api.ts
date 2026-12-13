import { itemApi } from "./item-api.ts";
import {
  SkillDetail,
  ItemKey,
  type CreateSkill,
  type EditSkill,
  type CopySkill,
  type SwitchSkill,
  type ReviewSkill,
  type Versioned,
} from "@dipper/core/browser";
import { run } from "../../api.ts";

export const skillApi = {
  ...itemApi<CreateSkill, typeof SkillDetail>("skill", SkillDetail),
  copy: async (input: CopySkill): Promise<SkillDetail> => run("skill.copy", input, SkillDetail),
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
};
export function selection({ id, version }: Versioned): Versioned {
  return { id, version };
}
