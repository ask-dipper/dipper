# Handoff: speed, easier installs and many users at once

Written 2026-12-23, when work stopped partway so it can continue on another device. Delete this file
before opening the pull request.

## What was asked

1. Make Dipper faster and easier to install, and let many people use it at once: measure, fix the
   TypeScript, move heavy work off the main thread, use Rust only where proven, and ship the Rust
   library prebuilt.
2. "open a PR when all the waves are done": one pull request to `main` from
   `claude/serene-cerf-rxanwd`. **It is not open yet.**

The decision behind the work: one server process, no repeated work, fair limits on scarce things,
then a small pool of read-only worker threads. No cluster, no replicas and no new Rust.

## Branches

| Branch | What it holds | State |
| --- | --- | --- |
| `claude/serene-cerf-rxanwd` | Waves 1 and 2, `main` up to #842, and small setup fixes | `pnpm check` passed at `84d50369` (3,117 tests). `3f5a31e1` after it had only focused tests and `pnpm check-fast`. |
| `claude/serene-cerf-rxanwd-turnfix` | Fixes for four confirmed problems in how queries and browser jobs wait their turn (`c44064cb`, `301ca6dc`) | The first commit was reviewed. The second fixes the three things that review found, and is not reviewed. All 3,131 tests passed, but that run failed on one file's formatting. That is fixed in the commit, and the rerun was stopped. |
| `claude/serene-cerf-rxanwd-readers` | Wave 3, the read workers (`480bf893`) | Built and tested, **not reviewed**. All 3,185 tests passed on the last run, which was stopped before its other checks ended. Its own stack test passed (10 tests). |

Both side branches start at `84d50369`. In a trial, `turnfix` merged without conflicts into the main
branch, and into `readers`.

## Read this first: `main` moved everything

`main` is now 5 commits ahead, and #851 moved Dipper into a `dipper/` folder. None of the three
branches has that. #848, #849 and #850 changed files too, and v0.11.0 was released, so this branch's
`CHANGELOG.md` entries must end up under the new "Unreleased" heading, not under 0.11.0.

## Next steps

1. Merge `turnfix` into `claude/serene-cerf-rxanwd` and run `pnpm check`.
2. Review `readers` before merging it. Try to prove that:
   - nothing crosses between people or goes stale after a change to `access.yaml`, a draft, a
     publish or an edit by hand;
   - DuckDB never loads in a worker, by any path: a worker that dies during a DuckDB statement ends
     the whole server;
   - `NeedsMain` is never swallowed, and never counts usage or runs a write twice;
   - no secret is sent to a worker or logged without need;
   - killing, hanging or exhausting a worker loses no one else's request;
   - with 0 workers nothing changes, and nothing from #842 was lost.
3. Decide whether the read workers are worth it (numbers below). They can be left out: nothing else
   depends on them. They could also ship turned off, with `DIPPER_READ_WORKERS=0` as the default.
4. Merge `origin/main`, minding the move into `dipper/`. New files here must land in it too, and
   paths in `native.yml`, `stack/` and the docs need a look.
5. Run `pnpm check`, `pnpm check:test --all` and `pnpm test:stack`, then a last load test.
6. Open the pull request. Delete this file and the two side branches once they are merged.

## Measurements

Acme, one server process, 4 cores, 50 people loading pages at once, all as the same person, in runs
of about 12 seconds. Expect about 15% noise. About 1 in 28 requests fails on purpose, because the
script asks for an app that doesn't exist.

| | Requests a second | `/healthz` p50 | Memory |
| --- | --- | --- | --- |
| Before | 38 | 288 ms | about 1 GB |
| Wave 1 | about 220 | 42-44 ms | 666 MB |
| Wave 2 | 225-233 | 47-48 ms | 514 MB |
| With #842 merged | 269-283 | 24-25 ms | 553 MB |

Read workers, from four alternating rounds on `readers`, 50 people. A fifth round is left out because
the machine was busy and both sides slowed: 177 requests a second with 2 workers, 218 with none.

| | 0 workers | 2 workers |
| --- | --- | --- |
| Requests a second | 271-310 | 281-342 |
| `/healthz` p50 | 22-25 ms | 3-4 ms |
| `calendar.get` p50 | 87-96 ms | 13-19 ms |
| `query.run` p50 | 267-301 ms | 365-415 ms |
| Memory after the run | 515-590 MB | 599-748 MB |

So workers keep small requests, chat and sign-in quick while others load dashboards. They hardly
raise the total, and queries take about a third longer under that load. They change little for one
person. One worker gave fewer requests a second (253-293), and three gave slower queries (614 ms).

Not measured: signed-in traffic, many people in different groups, Snowflake, real AI models, sandbox
runs, macOS, arm64, or an install on a clean machine.

To measure again, save the script at the end as `load.mjs` outside the repo and start the stack:

```sh
DIPPER_WEB_URL=http://127.0.0.1:5290 stack/client.sh node packages/server/src/main.ts --fixed-port
node load.mjs http://127.0.0.1:5290 50 12 page
```

Read workers start only when sign-in has a database, so set the sign-in settings in `.env.example`
as well as `DIPPER_READ_WORKERS`.

## Not tested yet

- The full `pnpm test:stack` and `pnpm check:test --all`.
- `render.stack.test.ts` and `export.stack.test.ts` on `turnfix`: a page's render token is now made
  just before its browser starts, and no real browser has tried that.
- Statistics and `code.run` limits against real containers: the sandbox image couldn't be built here.
- `.github/workflows/native.yml` has never run on GitHub. Until it runs on `main` there is no library
  to download, and setup falls back to Cargo or TypeScript.

Some tests hit their 5 second limit on a busy machine: `us-areas`, `us-markets`, driver tree,
workbook preview and `custom-bundler`. Run those alone before calling them broken.

## What the pull request should say

- The native workflow can write contents, attestations and ID tokens. Someone should review that.
- `concept/` changed in two places, sandbox and statistics limits. You approved both.
- New: exact Sigstore packages, and two `pnpm-workspace.yaml` overrides (minimatch and glob).
- If Postgres drops the connection, up to 500 usage events are lost and reported once.
- One person's big batch of queries ends about 20% later than before. Another person's query during
  it takes about 250 ms instead of 2.3 seconds.
- A query that waits 3 minutes for its turn says Dipper is busy.
- Left for later: DuckDB off the main thread, several processes, reused data results, a session
  cache, MCP and chat reads on workers, a bundled server and published images.
- Known and unchanged: `app.check` starts a type checker and a build for each custom card at once,
  with no limit. A warehouse tab refresh that its caller stops still drops the last values.

## The load script

```js
// closed-loop load: node load.mjs <base> <users> <seconds> [mix]
import http from "node:http";
const [base,users,secs,mix="page"]=process.argv.slice(2);
const agent=new http.Agent({keepAlive:true,maxSockets:Infinity});
const u=new URL(base);
const apps=["weekly-sales","margins","products","executive-overview"];
const ops={page:[["app.get",()=>({app:apps[Math.random()*4|0]})],["metric.list",()=>({})],["app.list",()=>({})],["home.metric.list",()=>({})],["query.run",()=>({measures:["orders.count"]})],["hub.list",()=>({})],["calendar.get",()=>({})]],
 ping:[["calendar.get",()=>({})]], list:[["metric.list",()=>({})]], query:[["query.run",()=>({measures:["orders.count"]})]]};
const lat={}; let err=0,n=0;
const call=(name,input)=>new Promise(r=>{const t=performance.now();const q=http.request({agent,host:u.hostname,port:u.port,method:"POST",path:`/api/commands/${name}?as=sam@acme.com`,headers:{"content-type":"application/json",origin:base}},s=>{let b="";s.on("data",d=>b.length<20&&(b+=d));s.on("end",()=>{(lat[name]??=[]).push(performance.now()-t);n++;if(!b.startsWith('{"ok":true'))err++;r()})});q.on("error",()=>{err++;r()});q.end(JSON.stringify(input))});
const end=performance.now()+secs*1000; let i=0;
const user=async k=>{let j=k;while(performance.now()<end){const [a,f]=ops[mix][j++%ops[mix].length];await call(a,f())}};
const health=[];let stop=false;const hz=(async()=>{while(!stop){const t=performance.now();await new Promise(r=>http.get(base+"/healthz",{agent:false},s=>{s.resume();s.on("end",r)}).on("error",r));health.push(performance.now()-t);await new Promise(r=>setTimeout(r,50))}})();
await Promise.all(Array.from({length:+users},(_,k)=>user(k)));stop=true;await hz;
const p=(a,q)=>{a.sort((x,y)=>x-y);return +a[Math.min(a.length-1,a.length*q|0)].toFixed(1)};
console.log(JSON.stringify({users:+users,mix,rps:+(n/secs).toFixed(1),err,health:{p50:p(health,.5),p99:p(health,.99)},cmd:Object.fromEntries(Object.entries(lat).map(([k,a])=>[k,[p(a,.5),p(a,.95)]]))}));
process.exit(0)
```
