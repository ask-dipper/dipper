// What a run of an alert needs from the process that makes it, for its pass and for alert.run.
import { alertDelivery } from "../alerts/deliver.ts";
import type { AlertParts } from "../alerts/run.ts";
import { readClientConfig } from "../client-config/file.ts";
import { mailOf, type SendMail } from "../email.ts";
import { ownerContext } from "./owner.ts";
import type { Setting } from "./setting.ts";

/** What sends alerts' email, or undefined on a stack with none set up. */
export const mailFor = ({ config, services }: Setting): SendMail | undefined =>
  services.mail ?? mailOf(config);

/** `report` is told of a failure that isn't an alert's own, such as a message that wasn't sent. */
export function alertParts(setting: Setting, report: (error: unknown) => void): AlertParts {
  const { config, stores, services } = setting;
  return {
    store: stores.alerts,
    settings: async () => {
      const { timezone, alertSettings } = await readClientConfig(config.repoDir);
      return { timezone, ...alertSettings };
    },
    contextOf: async (owner) => ownerContext(config, owner, { stores }),
    deliver: alertDelivery(config, {
      mail: mailFor(setting),
      inbox: stores.inbox,
      conversations: async () => (await services.agent?.())?.conversations,
      sent: (kind, channel) => services.log?.("alert_message_sent", { kind, channel }),
      report: (error) => {
        services.report("alerts", error);
      },
    }),
    report,
  };
}
