{#- On Snowflake, one table in a dataset can change without touching its
    siblings. Read the shape and creation time from the catalog and the data
    change token from Snowflake, never as a timestamp. Restrict both queries
    to ordinary, unquoted relations in the target database. No evidence for
    an input means it and all its descendants will be selected. -#}
{% macro snowflake__analytics_table_inventory() %}
    {%- set schemas = {} -%}
    {%- set inputs = {} -%}
    {%- set outputs = {} -%}
    {%- for node in graph.nodes.values() | list + graph.sources.values() | list -%}
        {%- set name = (node.relation_name or '') | upper -%}
        {%- if modules.re.fullmatch('[A-Z_][A-Z0-9_$]*([.][A-Z_][A-Z0-9_$]*){2}', name)
                and name.split('.')[0] == target.database | upper -%}
            {%- set database, schema, identifier = name.split('.') -%}
            {%- if node.resource_type == 'source' -%}
                {%- set names = [name] -%}
                {%- if node.meta.get('connections') -%}
                    {%- set names = [] -%}
                    {%- for key in enabled_connections(node.source_name) -%}
                        {%- set actual = ('raw_' ~ node.source_name ~ '_' ~ key) | upper -%}
                        {%- if not modules.re.fullmatch('[A-Z_][A-Z0-9_]*', actual) -%}
                            {{ exceptions.raise_compiler_error('Invalid connection schema') }}
                        {%- endif -%}
                        {%- do names.append(database ~ '.' ~ actual ~ '.' ~ identifier) -%}
                    {%- endfor -%}
                {%- endif -%}
                {%- do inputs.update({node.unique_id: names}) -%}
                {%- for item in names -%}
                    {%- do schemas.update({item.split('.')[1]: true}) -%}
                {%- endfor -%}
            {%- elif node.resource_type in ('model', 'seed', 'snapshot') -%}
                {%- do outputs.update({node.unique_id: (name, node.config.materialized)}) -%}
                {%- do schemas.update({schema: true}) -%}
            {%- endif -%}
        {%- endif -%}
    {%- endfor -%}
    {%- set tables = {} -%}
    {%- set views = {} -%}
    {%- if schemas -%}
        {%- set catalog -%}
            select table_schema, table_name, table_type,
                   date_part(epoch_nanosecond, created)::varchar || ':' ||
                   date_part(epoch_nanosecond, last_ddl)::varchar
            from {{ target.database }}.information_schema.tables
            where table_schema in ('{{ schemas | join("','") }}')
              and is_temporary = 'NO' and is_dynamic = 'NO'
              and is_iceberg = 'NO' and is_hybrid = 'NO'
        {%- endset -%}
        {%- for schema, identifier, kind, ddl in run_query(catalog).rows -%}
            {%- set name = target.database | upper ~ '.' ~ schema ~ '.' ~ identifier -%}
            {%- if kind == 'VIEW' -%}
                {%- do views.update({name: true}) -%}
            {%- elif kind == 'BASE TABLE' and ddl -%}
                {%- do tables.update({name: ddl}) -%}
            {%- endif -%}
        {%- endfor -%}
    {%- endif -%}
    {%- for id, output in outputs.items() -%}
        {%- set name, materialization = output -%}
        {%- if materialization == 'view' and name in views -%}
            {{- print('analytics-present-view ' ~ id) -}}
        {%- elif materialization in ('table', 'incremental', 'seed', 'snapshot') and name in tables -%}
            {{- print('analytics-present-table ' ~ id) -}}
        {%- endif -%}
    {%- endfor -%}
    {%- set raw = {} -%}
    {%- for names in inputs.values() -%}
        {%- for name in names if name in tables -%}
            {%- do raw.update({name: true}) -%}
        {%- endfor -%}
    {%- endfor -%}
    {%- set marks = {} -%}
    {%- for batch in raw | batch(256) -%}
        {%- set queries = [] -%}
        {%- for name in batch -%}
            {%- do queries.append("system$last_change_commit_time('" ~ name ~ "')::varchar as t" ~ loop.index) -%}
        {%- endfor -%}
        {%- set row = run_query('select ' ~ queries | join(', ')).rows[0] -%}
        {%- for name in batch -%}
            {%- set token = row[loop.index0] -%}
            {%- if token -%}
                {%- do marks.update({name: name ~ '=' ~ tables[name] ~ ':' ~ token}) -%}
            {%- endif -%}
        {%- endfor -%}
    {%- endfor -%}
    {%- for id, names in inputs.items() -%}
        {%- set found = [] -%}
        {%- for name in names if name in marks -%}
            {%- do found.append(marks[name]) -%}
        {%- endfor -%}
        {%- if found and found | length == names | length -%}
            {{- print('analytics-raw-loaded ' ~ id ~ ' ' ~ found | join(',')) -}}
        {%- endif -%}
    {%- endfor -%}
    {{- print('analytics-tracked-relations') -}}
{% endmacro %}
