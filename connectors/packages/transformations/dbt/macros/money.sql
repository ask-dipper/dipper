{#-
  A text count of micros (millionths of a currency unit) as an exact amount.
  Multiplying keeps the result a decimal; DuckDB's division returns a double.
-#}
{% macro micros_amount(column) -%}
    cast(cast({{ column }} as decimal(29, 0)) * 0.000001 as decimal(38, 9))
{%- endmacro %}

{#-
  A whole number of a currency's smallest unit, such as cents, as an exact
  amount, scaling ISO 4217 zero-decimal and three-decimal currencies properly.
  Returns null when currency is unknown so amounts are never mis-scaled.
-#}
{% macro minor_units_amount(column, currency) -%}
    cast(
        {{ column }} * case
            when {{ currency }} is null then null
            when {{ currency }} in (
                'BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA',
                'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'
            ) then 1
            when {{ currency }} in (
                'BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'
            ) then 0.001
            else 0.01
        end as decimal(38, 9)
    )
{%- endmacro %}
