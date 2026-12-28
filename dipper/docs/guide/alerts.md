---
title: Set an alert
for: everyone
commands: [alert.list, alert.get, alert.from_dataset, alert.preview, alert.create, alert.update, alert.pause, alert.resume, alert.run, alert.runs, alert.remove]
---

# Set an alert

An alert watches a number so you don’t have to. Pick a threshold, such as fewer
than 50 orders in a day or a refund rate above 8%, and Dipper tells you when
the number crosses it, in your [Inbox](inbox.md), by email or both. You stop opening a dashboard every morning just to
confirm nothing is wrong.

**Who can do this:** Anyone can set an alert on a number they can read, viewers included (up to 25
active alerts per person). Alerts are personal: yours go to you, and nobody else
sees them. Inbox always works. Email needs your workspace to have email set up.

## Create an alert

1. Start from a chart or from chat.

   - **From a chart:** on a published dashboard, set the filters you want, hover
     over the chart, open the **⋯** menu and choose **Alert me**. For a custom
     condition or schedule, choose **Custom** if chat is available. This opens
     chat without sending anything. Add your condition and schedule to the
     message, then send it. Dipper asks before creating the alert.
   - **From chat:** open **Ask** and describe what you want watched:

     > At 9 am every day, email me if we had fewer than 50 orders yesterday.

2. Check what’s being watched. An alert follows a single number. Starting from
   a chart copies its filters, not its breakdown — so if a chart shows four
   sales channels, the alert watches their combined total unless you filter to
   one channel first.
3. Set the condition and schedule. Pick whether the number goes above, falls
   below or reaches your threshold, and how often to check: every hour, every
   day or every week (in your workspace’s time zone). Under **Send to**, choose
   **Inbox**, **Email** or **Both**. Add a short note if you’d like a reminder in
   the message, such as “Check the Meta campaigns.”
4. Choose **Preview**. Dipper tests the check on current data and tells you
   “This would send now” or “This would not send now” without saving or sending
   anything. If it would fire right away and that’s not what you expected, tune
   the threshold first.
5. Choose **Make alert** to save it. You can find your alerts later under
   **Alerts** in your account menu, where you can check past runs, see the next
   run, change where an alert is sent, pause it or remove it.

## How often an alert messages you

![An alert watches one number against a threshold and sends one message when crossed, whereas a routine runs a prompt or saved skill on a schedule and posts its briefing in chat.](diagram:alerts-vs-routines)

Once created, an alert is independent of the chart you started from — editing
the dashboard later won’t change or break it.

Dipper messages you the first time the check turns true, then stays quiet while
the condition holds. Once the number recovers, the alert arms itself again — so
a slow week means one message, not seven. If you’d like repeat reminders while the
problem continues, a one-time alert, or a message when things return to normal,
ask for that in chat (for example, “Tell me when this alert clears”). Those
options live in chat rather than the form.

To check right now, ask Dipper to run the alert. It uses current data, keeps the run, and messages
you if the check is true, even if it already told you. Your workspace’s developers can run your
alert too, and see only whether it fired.

An alert warns you about an exception. For a regular briefing that arrives
whatever the numbers say, use a [routine](routines.md).

## Troubleshooting

- **No message arrived.** Open the alert from **Alerts**. Check where it’s sent
  and its last run.
  An alert skips a run when no new data has arrived since the last check, so
  stale data never triggers it. It also waits out your workspace’s **quiet
  period** if one is set, then runs once when that period ends. If the runs look
  normal and no message arrives, ask Dipper to run the alert now. It says if the workspace has no
  email set up or the message couldn’t be sent.
- **The email has no numbers in it.** If the check touches customer personal
  data, Dipper leaves the values out of the email for privacy. Follow the link
  in the email to view them in Dipper.
- **The alert paused itself.** Dipper pauses an alert if you lose access to the
  number, or after a week where every check fails. Once the cause is fixed, open
  the alert and choose **Turn on**.
- **There’s no Alert me button on a chart.** Charts built from custom
  calculations can’t be watched directly from the form. Ask Dipper in chat which
  metric you can set the alert on instead.
