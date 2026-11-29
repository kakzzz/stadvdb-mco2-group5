# Engine (Pair A: Lanz + Aaron)

Everything that touches the 3 databases lives here. Pair B's pages only call the functions exported by `index.js`.

## Current state

`index.js` has the full function list, but every function returns **fake data**. This lets Pair B build pages now. Pair A replaces each fake function with real logic during Phase 4.

## Planned files

| File | Job | Task |
|---|---|---|
| `db.js` | Connection pools to Node 1, 2, 3 (internal IPs from `.env`) | A1 |
| `router.js` | Decides which node a row belongs to (by year of `trans_date`) | A2 |
| `replication.js` | Copies writes to the other node(s) | A2 |
| `transactions.js` | Locks and isolation levels | A3 |
| `recovery.js` | Pending-changes log, fake failures, replay on recovery | A4 |
| `index.js` | The public functions Pair B uses | All |

## Rules

- Never use MySQL's built-in replication. We must code our own (FAQ #4).
- Keep the function names and inputs the same as in `docs/TASKS.md`. If one must change, tell Pair B first.
- Every write should go through a transaction, so the concurrency tests make sense.
