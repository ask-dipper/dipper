{# Acme builds every reporting table in one dbt build, with one writer. A load
   can finish during the build: never read the live source times on success. #}
{# Acme's serving project has no DBT_NAMESPACE. In particular a Dipper Connectors
   draft check sets its own namespace even for a successful full build. #}
{% macro acme_publication() %}
    {{ return(execute and flags.WHICH == 'build' and target.name == 'lake'
              and target.schema == 'main' and not env_var('DBT_NAMESPACE', '')) }}
{% endmacro %}

{% macro capture_inputs() %}
    {% if acme_publication() %}
        create or replace table lake.main.build_inputs as
        select source, complete_until, '{{ invocation_id }}' as build_id
        from lake.pipelines.coverage
    {% endif %}
{% endmacro %}

{% macro publish_inputs(results) %}
    {% if acme_publication() %}
        {% set built = [] %}
        {% for result in results %}
            {% if result.status not in ['success', 'pass'] %}
                {{ return('') }}
            {% endif %}
            {% do built.append(result.node.unique_id) %}
        {% endfor %}
        {# A selection or a skipped table is not a publication of the whole project. #}
        {% for node in graph.nodes.values() %}
            {% if node.resource_type == 'model' and node.config.materialized != 'ephemeral'
                  and node.unique_id not in built %}
                {{ return('') }}
            {% endif %}
        {% endfor %}
        create or replace table lake.main.report_coverage as
        select source, complete_until from lake.main.build_inputs
        where build_id = '{{ invocation_id }}'
    {% endif %}
{% endmacro %}
