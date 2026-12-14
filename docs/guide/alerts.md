---
title: Set an email alert
for: everyone
commands: [alert.list, alert.get, alert.from_dataset, alert.preview, alert.create, alert.update, alert.pause, alert.resume, alert.runs, alert.remove]
---

# Set an email alert

An alert watches a number so you don’t have to. Pick a threshold, such as fewer
than 50 orders in a day or a refund rate above 8%, and Dipper emails you when
the number crosses it. You stop opening a dashboard every morning just to
confirm nothing is wrong.

**Who can do this:** Anyone can set an alert on a number they can read, viewers included. Alerts are
personal: yours email you, and nobody else sees them. Your workspace needs
email delivery set up for the messages to go out.

## Create an alert

1. Start from a chart or from chat.

   - **From a chart:** on a published dashboard, set the filters you want, point
     at the chart and choose the bell, **Alert me**.
   - **From chat:** open **Ask** and describe it:

     > At 9 am every day, email me if we had fewer than 50 orders yesterday.

2. Check what’s being watched. The alert follows one number. Starting from
   a chart copies the chart’s filters, not its breakdown. If the chart shows
   four sales channels, the alert watches their total unless you filter to one
   channel first.
3. Set the condition and the schedule. Choose whether the number goes above,
   falls below or reaches your threshold, and how often to check: every hour,
   every day or every week. Times are in your workspace’s time zone. Add a note
   if you’d like a reminder in the email, such as “Check the Meta campaigns.”
4. Choose **Preview**. Dipper runs the check on current data and tells you
   “This would send now” or “This would not send now.” Nothing is saved or sent.
   If it would send now and you didn’t expect that, adjust the threshold.
5. Save the alert. To find it later, open **Alerts** from your account menu. You
   can see when it next runs, read its past checks, pause it or remove it.

## How often an alert emails you

The alert belongs to you and is separate from the chart you started from.
Editing the chart later doesn’t change the alert.

Dipper emails you when the check first becomes true, then stays quiet while it
remains true. Once the number recovers, the alert is ready to send again. So
a week of low orders means one email, not seven. If you’d like reminders while
the problem lasts, or a message when it clears, ask in chat: “Tell me when this
alert clears.”

An alert tells you about an exception. For a report that arrives every Monday
whatever the numbers say, use a [routine](routines.md).

## Troubleshooting

- **No email arrived.** Open the alert and read its last run. An alert skips
  a check when no new data has loaded since the last one, so old data never
  triggers it. It also waits out your workspace’s quiet hours, if any are set.
  If the runs look right and nothing arrives, ask your admin whether email
  delivery is set up.
- **The email has no numbers in it.** If the check reads customers’ personal
  details, Dipper leaves the values out of the email. Open the alert in Dipper
  to see them.
- **The alert paused itself.** That happens if you lose access to the number, or
  after a week in which every check failed. Fix the cause, then resume it.
- **There’s no Alert me on a chart.** Some calculated charts can’t be watched
  directly. Ask Dipper which metric you can set the alert on instead.
