// Reads and checks the client repo's orders.yaml (concept/reordering.md#setting-it-up).
import { CommandError } from "../errors.ts";
import { checkYaml, withProblems, type Checked } from "../parse.ts";
import { checkRepoFile } from "../repo/files.ts";
import { OrdersFile, TO_SUPPLIERS } from "./schema.ts";

export const ORDERS_FILE = "orders.yaml";

/** What the schema can't show. `people` are the emails in access.yaml. */
export function ordersProblems(
  { send_to: to, suppliers, products }: OrdersFile,
  people: readonly string[],
): string[] {
  const problems: string[] = [];
  if (to !== TO_SUPPLIERS && !people.some((each) => each.toLowerCase() === to.toLowerCase())) {
    problems.push(
      `send_to is ${to}, which access.yaml doesn't list. Name a buyer, or ${TO_SUPPLIERS}.`,
    );
  }
  for (const [name, { email }] of Object.entries(suppliers)) {
    if (to === TO_SUPPLIERS && email === undefined) {
      problems.push(`The supplier ${name} has no email, and orders go to suppliers.`);
    }
  }
  for (const [sku, { supplier }] of Object.entries(products)) {
    if (!Object.hasOwn(suppliers, supplier)) {
      problems.push(`${sku} comes from ${supplier}, which isn't under suppliers.`);
    }
  }
  return problems;
}

const checkOrders = (text: string, people: readonly string[]): Checked<OrdersFile> =>
  withProblems(checkYaml(OrdersFile, text), (file) => ordersProblems(file, people));

export const checkOrdersFile = async (
  repoDir: string,
  people: readonly string[],
): Promise<Checked<OrdersFile> | undefined> =>
  checkRepoFile(repoDir, ORDERS_FILE, (text) => checkOrders(text, people));

/** The set-up, or a refusal that says what to do first. */
export async function ordersSetup(repoDir: string, people: readonly string[]): Promise<OrdersFile> {
  const checked = await checkOrdersFile(repoDir, people);
  if (checked === undefined) {
    throw new CommandError(
      "not_found",
      `Reordering isn't set up. A developer sets it up with order.setup.publish, which writes ${ORDERS_FILE}.`,
    );
  }
  if ("problems" in checked) {
    throw new CommandError(
      "conflict",
      `${ORDERS_FILE} has problems. ${checked.problems.join(" ")}`,
    );
  }
  return checked.value;
}
