# @graindoc/aql

## 0.3.2

- Update @graindoc/model to 1.0.0.

## 0.3.1

- Update @graindoc/model to 0.3.0.

## 0.3.0

- Query hosted SQLite releases through AQL. Render from package, export and declaration rows, filter text columns with `inArray`, and reuse the selected declaration when rendering a reference page. Existing SQLite release data is indexed on first access.

## 0.2.0

- Query Symbol, Declaration and Export as separate tables. Join overloads, merged declarations and public aliases using symbolId. Rebuild existing SQLite snapshots with writeSQLite to enable the new tables.

## 0.1.0

- Publish the typed AQL language independently. Import queries, columns, joins and plan types from @graindoc/aql. Connections and storage remain in @graindoc/crawler, whose existing AQL entry re-exports the same language.
