# No function results

The local stack mounts this folder at `/var/lib/analytics/function-results` when
`FUNCTION_RESULTS_HOST_DIR` is unset. `ANALYTICS_FUNCTION_RESULTS` is then empty,
so `function_results_load` doesn't register (see
[function results](../README.md#function-results)).
