---
title: Set an alert
for: everyone
commands: [routine.list, routine.get, routine.from_dataset, routine.preview, routine.create, routine.update, routine.pause, routine.resume, routine.run, routine.runs, routine.remove]
---

# Set an alert

An alert watches a number so you don’t have to. Pick a threshold, such as fewer
than 50 orders in a day or a refund rate above 8%, and Dipper tells you when
the number crosses it, in your [Inbox](inbox.md), by email or both. You stop opening a dashboard every morning just to
confirm nothing is wrong. An alert is the simplest kind of [routine](routines.md): it only checks.

**Who can do this:** Anyone can set an alert on a number they can read, viewers included (up to 25
active per person). Alerts are personal: yours go to you, and nobody else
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
   one channel first. A calculation, such as a forecast or a score, is watched as the
   chart shows it, and the message says it is a custom calculation.
3. Set the condition and schedule. Pick whether the number goes above, falls
   below or reaches your threshold, and how often to check: every hour, every
   day or every week (in your workspace’s time zone). Under **Send to**, choose
   **Inbox**, **Email** or **Both**. Add a short note if you’d like a reminder in
   the message, such as “Check the Meta campaigns.” An alert you ask for in chat goes to both
   unless you say otherwise, or to Inbox alone if your workspace has no email set up. If email is
   set up later, turn it on from the alert’s page.
4. Choose **Preview**. Dipper tests the check on current data and tells you
   “This would send now” or “This would not send now” without saving or sending
   anything. If it would fire right away and that’s not what you expected, tune
   the threshold first.
5. Choose **Make alert** to save it. You can find your alerts later under
   **Routines** in your account menu, where you can check past runs, see the next
   run, change where an alert is sent, pause it or remove it.

## How often an alert messages you

![A routine with only a check watches one number and sends one message when it crosses a threshold. A routine with a prompt or saved skill posts its answer in chat.](diagram:alerts-vs-routines)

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

## Have Dipper look into it

A message says that a number moved, not why. Ask for the work in the same sentence:

> When refunds pass 8% in a day, find out which products caused it and tell me in chat.

Dipper checks on the schedule and does the work only when the check turns true. The answer
arrives in the routine’s own conversation instead of an alert message. For a regular briefing that
arrives whatever the numbers say, make a [routine](routines.md) without a check.

## Start on new data

Some work should wait for the data and not for a number or a time. Ask for that:

> Each time new orders data comes in, brief me on yesterday’s sales.

Dipper looks every hour, unless you say otherwise, and starts once for each load. When
several sources feed the numbers, it waits until all of them have more. Leave out the
work and you only get a message that the data is in.

If Dipper can’t tell when that data last changed, it says so. Use a time or a limit on a
number then.

## Troubleshooting

- **No message arrived.** Open the alert from **Routines**. Check where it’s sent
  and its last run.
  An alert skips a run when no new data has arrived since the last check, so
  stale data never triggers it. It also waits out your workspace’s **quiet
  period** if one is set, then runs once when that period ends. If a check was true
  and its message couldn’t be sent, the run says why under **Told you**, such as
  when your workspace has no email set up. An alert sent to both says there if only one arrived.
- **The email has no numbers in it.** If the check touches customer personal
  data, Dipper leaves the values out of the email for privacy. Follow the link
  in the email to view them in Dipper.
- **The alert paused itself.** Dipper pauses an alert if you lose access to the
  number, or after a week where every check fails. Once the cause is fixed, open
  the alert and choose **Turn on**.
- **Alert me asks me to describe it in chat.** The chart shows several numbers, such as a
  forecast for each week, so there isn’t one to set a limit on. Say which one you mean, such as
  “the newest week” or “any week below 1,000”.
