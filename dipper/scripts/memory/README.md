# Memory measurement

Measures the memory of the hosted Dipper on Acme's made-up data: the web server and every process
it starts, and every container. It never runs by itself, and no check waits for it. From any branch:

```sh
gh workflow run dipper-memory.yml --ref "$(git branch --show-current)"
```

Three free GitHub runners repeat it, and the run's summary page shows the tables. Add
`-f growth=60` to look for leaks: it repeats everyday work for an hour, and a shorter time says
little about a leak. Run it on `main` too, and compare the two summaries.

| Measure | Meaning, in MB of memory that only an exit gives back |
| --- | --- |
| `idle` | the mean once the server and Cube have started and settled |
| `peak` | the most at any second of the work |
| `after_load` | the mean from 20 seconds after the work |
| `growth` | MB an hour over the later half of the growth load |

File cache has a column of its own, since the kernel drops it when it needs room.

## When to add a scenario

Every process and container is sampled, so a new one shows up without an entry. Add an entry to
[`scenarios.ts`](scenarios.ts) for a feature that:

- starts a process, a worker or a container;
- keeps something between requests, such as a cache or a pool;
- or holds data in memory that grows with a client's data, such as rows, files or a model.

No entry is needed for an ordinary command, page or chart, which the entries here stand for.
`scenarios.test.ts` fails when a file in `packages/` starts a process or worker that no scenario
measures or excuses. Nothing can check for the other two.
