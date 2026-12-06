// The Cube access groups required to see the full model.
import { DIPPER_GROUP, listGroups } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";

/** Every group in access.yaml, and Dipper's own. Together they see the whole model. */
export async function modelGroups(repoDir: string): Promise<string[]> {
  return [...listGroups(await readAccessFile(repoDir)), DIPPER_GROUP];
}
