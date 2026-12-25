# Rules

Rules say what may happen in the company's name without a question, what needs whose yes, and what never may. A command's own checks still hold: a rule never lets someone do what their role doesn't.

Today one command takes rules: [`order.send`](reordering.md). Every other change asks [the person it runs as](work.md#a-yes).

## The file

`rules.yaml` in the client repo holds them, by command, so Git keeps who changed what and when:

```yaml
order.send:
  rules:
    - when: [{ fact: cost, days: 7, per: supplier, most: 5000 }]
      then: go
    - when: [{ fact: via, is: agent }, { fact: cost, over: 1000 }]
      then: { approve: [finance] }
  otherwise: { approve: [admins] }
```

- **A fact** is what the change says about itself. An order says its cost, quantity, supplier and product. `via` is how it was asked for: person, agent or clock.
- **`most`, `over`** compare a number, and **`is`** compares text.
- **`days`** adds the fact up over every such change in that many days, this one included. With `per`, it adds up only those with the same supplier, say.
- **`then`** is `go`, `ask`, `approve` or `never`. `ask` asks the person it runs as. `approve` asks someone else, who is in all the groups it names. `admins` is every admin.

## How they decide

- **The strictest rule that fits wins:** never, then approve, then ask, then go. Their order in the file doesn't matter. When several want approval, whoever agrees must be in all their groups.
- **A rule that can't be checked stops the change.** So does a file with a mistake in it. `workspace.validate` names the mistake.
- **Nobody agrees to their own work:** not whoever it runs as, whoever asked for it, or whoever wrote what it would send. Dipper's support account never counts.
- **They are read again as the change begins,** with everything it would do and the groups of whoever agreed. A yes from someone who has since left the group doesn't count, and the question is asked again.
- **A limit holds for changes at the same moment.** They are weighed one after another, so two can't both fit under what is left of it. A change that may have happened counts.

## Without rules

When the company has none for it, an order needs a yes from an admin who didn't write it. A company with one person then can't send one, so it writes a rule first, such as `otherwise: ask`.

## Changing them

`rules.get` shows them in words to everyone. An admin changes them with `rules.publish`, most often by asking in chat, and is shown the new rules in words first. No approval mode, rule or routine lets a change of rules go ahead by itself, and neither Claude nor ChatGPT has the command.

A new rule counts at once, also for work that already has a yes. Renaming a group changes its name here too, and a group that a rule needs can't be removed.
