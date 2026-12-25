- Ask chat to name or sort rows that already exist, such as "group our customers and name each
  group". The new `ai.ask` command adds the names as a real column you can chart by, marked as
  written by AI. It counts toward your AI limits. Upgrade step: none.
- A skill's file can list the columns of the table it closes with under `output`, and Dipper checks
  them. Upgrade step: if a skill already has an `output` field, run `dipper validate` and follow
  what it says, or rename the field.
