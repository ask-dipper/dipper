// The two named Google Sheets connections used by the source.table command tests.
export const SHEET = "1AbC_dEf-123";
export const CLIENT_YAML = `version: 1
client: acme
sources:
  google_sheets:
    # The planning team's spreadsheets.
    catalog:
      tables:
        item_master:
          spreadsheet_id: ${SHEET}
          tab_id: 0
        targets:
          spreadsheet_id: ${SHEET}
          tab_id: 5
      schedule:
        refresh: daily
    finance:
      tables:
        budget:
          spreadsheet_id: ${SHEET}
          tab_id: 912
      schedule:
        refresh: daily
  bigquery:
    vendor:
      project: vendor-project
      dataset: exports
      billing_project: billing-project
      location: US
      tables:
        orders:
          mode: scd2
        inventory:
          mode: snapshot
`;
export const TARGETS = `        targets:\n          spreadsheet_id: ${SHEET}\n          tab_id: 5\n`;
export const DECLARED = "transform/models/staging/catalog/_catalog__sources.yml";
export const DECLARED_TEXT = `# Written by Dipper's source.declare.
version: 2
sources:
  - name: catalog
    schema: raw_catalog
    tables:
      - name: item_master
        columns:
          - { name: sku, data_type: varchar, config: { meta: { pii: false } } }
      - name: targets
        columns:
          - { name: month, data_type: varchar, config: { meta: { pii: false } } }
      - name: targets_keys
        columns:
          - { name: month, data_type: varchar, config: { meta: { pii: false } } }
`;
