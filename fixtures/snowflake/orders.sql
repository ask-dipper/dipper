-- Six synthetic rows. ID identifies a row. The business key "Order ID" repeats.
SELECT column1 AS id, column2::NUMBER(38,0) AS "Order ID", column3 AS region,
       column4 AS amount, column5::TIMESTAMP_NTZ AS ordered_at,
       IFF(column1 = 1, NULL, REPEAT('x', 205)) AS notes
FROM VALUES
    (1, 9007199254740993, 'East',  12, '2026-01-02 12:00:00'),
    (2, 9007199254740993, 'East',  14, '2026-01-03 12:00:00'),
    (3, 9007199254740993, 'West',  15, '2026-01-04 12:00:00'),
    (4,               42, 'West',  19, '2026-01-05 12:00:00'),
    (5,               42, 'West',   8, '2026-01-06 12:00:00'),
    (6,              100, 'East', 999, '2026-02-03 12:00:00')
