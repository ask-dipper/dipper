"""One rule names every source's raw schema and state folder."""

from analytics_client_config import raw_dataset_name, raw_target_name


def test_a_connections_dot_becomes_an_underscore() -> None:
    assert raw_target_name("shopify_orders") == "shopify_orders"
    assert raw_target_name("veracore.oms") == "veracore_oms"
    assert raw_dataset_name("shopify_orders") == "raw_shopify_orders"
    assert raw_dataset_name("veracore.oms") == "raw_veracore_oms"
