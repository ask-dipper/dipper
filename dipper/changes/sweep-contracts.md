- A table's highlight on a date now works. It used to miss a date the table groups by week, month or
  another period, and "equals" or "on or before" a day left that day out. Upgrade step: none.
- Restoring an earlier version of an app keeps what its tables have since been allowed to hold, such
  as an optional column or a new choice, so the restored app can be published. Upgrade step: none.
- Copying a chart whose SQL starts with a query in parentheses, such as `(SELECT …) UNION ALL SELECT …`,
  renames every dataset it reads, so the copy reads its own. Upgrade step: none.
- A starter layout works on a slide with a long ID. When the brand library holds two versions of one
  layout, a new slide uses the one the layout list names. Upgrade step: none.
