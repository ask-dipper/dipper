// Example input: complete order lines for a cohort with 90 days of follow-up.
// Order sequence is computed before selecting blanket colors.
export const basketPairsSql = `WITH ordered AS (
  SELECT *, dense_rank() OVER (PARTITION BY buyer ORDER BY ordered_at, order_id) AS basket
  FROM order_lines
), first_colors AS (
  SELECT DISTINCT buyer, ordered_at, color FROM ordered
  WHERE basket = 1 AND product = 'blanket' AND color IS NOT NULL
), second_colors AS (
  SELECT buyer, ordered_at, CASE WHEN product = 'blanket' THEN color END AS color
  FROM ordered WHERE basket = 2
), pairs AS (
  SELECT DISTINCT f.buyer, f.color AS first_color,
    CASE WHEN s.buyer IS NULL THEN 'No second order within 90 days'
         WHEN count(s.color) OVER (PARTITION BY f.buyer) = 0 THEN 'No blanket color'
         ELSE s.color END AS next_color
  FROM first_colors f LEFT JOIN second_colors s ON s.buyer = f.buyer
    AND cast(s.ordered_at AS TIMESTAMP) <= cast(f.ordered_at AS TIMESTAMP) + INTERVAL '90 days'
) SELECT 'First basket' AS from_stage, first_color, 'Second basket' AS to_stage,
    next_color, count(*) AS pair_count FROM pairs WHERE next_color IS NOT NULL GROUP BY ALL`;
