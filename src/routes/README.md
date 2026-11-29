# Routes (Pair B: Sofia + Alliyah)

Routes are the URLs of the web app. Each route calls a function from `../engine` and renders a page from `../views`.

## Planned routes

| URL | Page | Engine function | Task |
|---|---|---|---|
| `/` | Home: which node am I on, node status | `getNodeStatus()` | B1 |
| `/transactions` | Search and view list | `search()` | B1 |
| `/transactions/:id` | View one | `getById()` | B1 |
| `/transactions/new` | Insert form | `insert()` | B1 |
| `/transactions/:id/edit` | Update form | `update()` | B1 |
| `/transactions/:id/delete` | Delete | `remove()` | B1 |
| `/reports` | 2 to 3 text reports | `getReport()` | B1 |
| `/simulate/concurrency` | Run concurrency cases 1 to 3, pick isolation level | `setIsolationLevel()` + engine calls | B2 |
| `/simulate/recovery` | Fail/recover nodes, see pending log | `failNode()`, `recoverNode()`, `getPendingLog()` | B2 |

## Tip

The engine returns fake data right now, so you can build every page today. When Pair A finishes the real logic, the pages keep working with no changes.
