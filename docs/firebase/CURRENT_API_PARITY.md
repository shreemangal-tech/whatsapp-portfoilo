# Current PostgreSQL / Firebase API parity

Generated from current NestJS controllers and native OpenAPI by `node infra/firebase/api-parity.mjs --write`. This checks route presence and success codes; it does not prove domain, error, body or background-worker parity. Acknowledged omissions remain unfinished work. A successful check means no unreviewed drift; it does not mean both backends are equivalent.

Retained operations: 153; native: 167; shared: 153. Route and success-code equivalence: **yes**.

## Missing retained operations

| Method | Route | Remaining work |
| ------ | ----- | -------------- |

## Different success/processing contracts

| Method | Route | SQL | Firebase | Reason |
| ------ | ----- | --- | -------- | ------ |
