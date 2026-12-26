{#-
  A text count of micros (millionths of a currency unit) as an exact amount.
  Multiplying keeps the result a decimal; DuckDB's division returns a double.
-#}
{% macro micros_amount(column) -%}
    cast(cast({{ column }} as decimal(29, 0)) * 0.000001 as decimal(38, 9))
{%- endmacro %}

{#-
  A whole number of a currency's smallest unit, such as cents, as an exact
  amount. The yen has no smaller unit.
-#}
{% macro minor_units_amount(column, currency) -%}
    cast({{ column }} * case when {{ currency }} = 'JPY' then 1 else 0.01 end as decimal(38, 9))
{%- endmacro %}
