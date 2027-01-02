# A client's own pipes

A client may keep pipes of its own for tools the toolkit doesn't cover
([ADR 0049](../../../docs/adrs/0049-run-a-clients-own-pipes-from-its-repository.md)).
Each is dlt's REST API settings in `pipes/<name>.yaml` in the client
repository, with the hosts it may reach; its key is in `<name>.json` in the
settings folder. The client owns the pipe: the toolkit never holds it.

```yaml
hosts: [api.example.com]
client:
  base_url: https://api.example.com/v1/
  auth: {type: bearer, token: {setting: api_token}}
  paginator: {type: json_link, next_url_path: next}
resource_defaults: {primary_key: id}
resources:
  - name: tickets
    endpoint: {path: tickets, data_selector: data}
```

- **Secrets by name only.** The sign-in (`bearer`, `api_key` or `http_basic`)
  names each secret as `{setting: <name>}` from the settings file; a written
  secret, a sign-in header, or a setting anywhere else is refused.
- **Hosts.** `base_url` uses HTTPS and one of `hosts`, no other value may hold
  an address, and every request, redirect or next page to another host or
  over plain HTTP is refused before it is sent. With encrypted settings the
  exact set of hosts must also match the approval inside the key, including
  when checking an earlier commit. [Confirm existing pipe hosts](../../../docs/encrypted-source-settings.md#confirm-custom-pipe-hosts)
  on the first migration. A host change requires a new key approval.
- **Reads only.** A pipe can't change anything in the tool
  ([ADR 0108](../../../docs/adrs/0108-let-a-clients-pipes-only-read.md)). It
  sends a GET, and a POST only to a path the file lists in `reads`, for a
  search, a report or a sign-in that trades a secret for a token:

  ```yaml
  reads: [oauth/token, tickets/search]
  ```

  Each is a path under `base_url`, or a whole address at one of `hosts`, and
  matches exactly. Any other method is refused before it is sent, and so is a
  request that names another method in a header, a parameter or its body, that
  holds a GraphQL mutation, or whose body comes in parts (`multipart/`), which
  isn't read. Give the pipe a read-only key where the tool has one: nothing
  here can tell what a GET does.
- **Read by day.** `incremental` says how the API is asked for some days
  ([ADR 0113](../../../docs/adrs/0113-load-a-clients-pipes-by-day.md)):

  ```yaml
  resources:
    - name: tickets
      primary_key: id
      endpoint:
        path: tickets
        data_selector: data
        incremental:
          cursor_path: updated_at
          start_param: updated_after
          end_param: updated_before
          initial_value: "2024-01-01T00:00:00Z"
  ```

  `initial_value` is the first day of history, written as the API writes a
  time: a date, a date and time, or a Unix time in seconds or milliseconds.
  Each run fills `start_param` and `end_param` in the same form, or
  `{incremental.start_value}` and `{incremental.end_value}` anywhere in the
  endpoint, such as a search's `json`. The end is not included. For dates it is
  the day after the last. Filter on when a row changed where the API can, so late
  changes load. Each run also reads the day before; `lag` widens that, in days
  for a date and seconds for a time. Leave `end_param` out only when the API has
  none: every read then answers with all rows since its start, and one run loads
  the whole history.
- **Read whole.** A resource without `incremental` is read in full and
  replaces its table, once a day when an hourly pipe has other tables read by day; `write_disposition: merge` keeps
  rows that are gone from the tool. A resource read through another, with
  `{resources.<name>.<field>}`, is read by day when that one is. Nothing
  appends. A cursor that isn't a time, such as an ID, is refused: leave
  `incremental` out.
- **Column types stay.** A column takes the type of its first rows, or the one
  the resource declares, as in `columns: {total: {data_type: decimal}}`. A value
  of another type fails the check or load and names the column. Declare money as
  a decimal: whole amounts alone would make it an integer. A loaded table keeps
  its types, so after changing one, delete the pipe's data and load it again.
- **Rate limits.** A refused request is tried again four times over 75
  seconds, or when the API's `Retry-After` says, which outlasts a limit
  counted by the minute.
- **Checking a draft.** With `ANALYTICS_CLIENT_REPO` set, the startable job
  `source_check` takes a commit or branch (`ref`) and the pipe's `name`, and
  loads at most 1,000 rows per resource within 10 minutes into
  `check_<name>`, replacing an earlier check. Its run metadata holds the
  commit, hosts and each table's rows, columns and types and up to 5 sample
  rows. The report masks pipe credentials in sample values and errors,
  including the encoded username and password sent together for HTTP Basic.
  Samples may still hold personal data. Protect access to both the report
  and the warehouse. Masking a preview does not change the source data
  loaded into the scratch or raw dataset.
  The startable job `source_check_drop` takes the pipe's `name` and drops
  `check_<name>` and everything in it, refusing while a `source_check` of that
  name is queued or running
  ([ADR 0061](../../../docs/adrs/0061-delete-data-through-named-jobs.md)).
  Run again, it finds nothing and says so.
- **Deleting a pipe's data.** Once a pipe is off, removed from `client.yaml`
  and from the repository, `source_drop` with the pipe's name deletes
  `raw_<name>`, `check_<name>`, its state and its assets' materializations.
  The repository's history is how it knows the name; the client's own models
  of the pipe are dropped with `dbt_model_drop`.
- **Python where the settings fall short.** A resource may name a function
  in `pipes/<name>.py` instead of an endpoint
  ([ADR 0051](../../../docs/adrs/0051-run-a-pipes-python-in-a-process-of-its-own.md)):

  ```yaml
  reads: [token]
  python: {settings: [client_secret]}
  resources:
    - name: tickets
      python: tickets
      primary_key: id
      incremental: {cursor_path: updated_at, initial_value: "2024-01-01"}
  ```

  ```python
  def tickets(http, since, until):
      secret = http.setting("client_secret")
      token = http.post("token", json={"secret": secret}).json()["token"]
      page = http.get(
          "tickets",
          params={"since": since, "until": until},
          headers={"Authorization": "Bearer " + token},
      )
      yield page.json()["data"]
  ```

  The function is a plain generator that yields rows as dicts or lists of
  dicts. `since` and `until` are the days to read, written as `initial_value`
  is and up to but not including `until`; both are None for a resource without
  `incremental`. It runs in a process of its own
  with an empty environment and never in Dagster's. It holds no key: `http`
  asks the toolkit for each request, which sends it through the same
  host-bound session with the pipe's sign-in, fills in `http.setting(<name>)`
  for the settings `python.settings` lists, and replaces the pipe's secrets
  in every response, binary ones too. `http.get` and `http.post` take
  `params`, `headers`, `json`, `data` and `binary=True`, and return
  `status`, `ok`, `headers`, `text`, `content` and `json()`. A refused
  request raises `HttpError`. The
  code may import only the modules `contract.json` lists under
  `client_pipes.python.imports` (`code_rules.ALLOWED_IMPORTS`), and code that
  reads Python's internals is refused before it runs. One function may run
  for 10 minutes and make 5,000 requests.
- **Loading a published pipe.** A pipe is published once its file is in the
  client repository's latest commit. Listing it under `pipes` in
  `client.yaml` gives it the startable job `pipe_<name>_load`, and with
  `schedule.refresh` the schedule `pipe_<name>_refresh_schedule`, stopped at
  first, at `hourly`, `daily` or `weekly`
  ([ADR 0050](../../../docs/adrs/0050-load-a-clients-published-pipes-on-a-schedule.md)).
  It loads as a built-in source does: an asset per table, daily partitions
  from the first day the file names, and coverage in `pipelines.coverage`. A
  pipe with a table read by day needs a history load first. An hourly refresh
  reads today's rows, and `pipe_<name>_daily_audit_schedule` reads the day
  before again and the tables read whole, at `schedule.audits.daily.at`.
  A run reads the file from the latest commit, never a draft's branch, and
  loads into `raw_<name>` under the same rules as a check. The definitions read
  it too, for its tables, so reload the code location after publishing. A
  pipe that is missing or breaks a rule keeps a job that fails with the reason,
  and other loads go on. Listing a pipe needs `ANALYTICS_CLIENT_REPO`; without
  it definitions stop loading. A pipe's name may not be a toolkit source's or
  connector's, such as `shopify`, or start like a connection's, such as
  `bigquery_goodday`, and a check refuses such a name too.
- **After a crash.** Loads follow the [write policy](adding-a-source.md#write-policy)
  every source does. Run the load again: reading the same days twice is harmless.
- **Why a pipe's run failed.** A failed check or load says the step and
  resource, and for a refused request its method, address, HTTP status and
  the start of the response, in the failure's message and as its metadata
  (`step`, `resource`, `status`, `url`, `response`, `error`), with every
  secret replaced before shortening the text, including JSON strings and
  URL or form encodings
  ([ADR 0056](../../../docs/adrs/0056-say-why-a-pipes-run-failed.md)).

## Check Python pipe isolation

Use the pinned Linux ingestion image for both checks and loads. Before
upgrading, run a representative Python pipe check in an isolated copy on
the target host. The child preloads the allowed modules and installs a
[system call filter](../../../docs/adrs/0092-restrict-system-calls-in-python-pipe-processes.md)
before it accepts code. Direct file reads, new processes and direct
network connections are unavailable. Use the pipe's `http` argument for
requests. Test custom file formats and encodings with the release image.

If a worker reports that Python pipe isolation is unavailable, keep the
pipe paused. Check that the image includes `libseccomp.so.2` and that the
Linux host and container policy permit loading a more restrictive filter.
Keep the container's existing security policy enabled. A declarative
resource without Python needs no child process.
