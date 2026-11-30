# Engine (Pair A: Lanz + Aaron)

Everything that touches the 3 databases lives here. Pair B's pages only call the functions exported by `index.js`.

## Files

| File | Job | Status |
|---|---|---|
| `db.js` | Connections to Node 1, 2, 3; checks which are online; holds the isolation level | ✅ A2 |
| `router.js` | The fragmentation rule: which nodes hold a row (by year of `trans_date`) | ✅ A2 |
| `replication.js` | Our update and replication strategy (the 6-step write algorithm) | ✅ A2 |
| `index.js` | The public functions Pair B uses | ✅ A2 (recovery replay is A4) |

## Update and replication strategy (multi-master)

Every row has 2 copies: Node 1, and its fragment (Node 2 for 1993 to 1996, Node 3 for 1997 to 1998).

Every insert, update, and delete runs this:

1. Find the row's 2 copies. Order: Node 1 first, then the fragment.
2. Start a transaction on each copy that is online.
3. Lock the row on each copy, in that order (`SELECT ... FOR UPDATE`).
4. Apply the change to each online copy.
5. For each offline copy, write a `PENDING` note in `replication_log`, on the first online copy, **inside the same transaction**.
6. Commit, in the same order.

- **Locks** stop two users from overwriting each other.
- **The fixed order** (Node 1 first) prevents deadlocks.
- **The note in the same transaction** means a change can never be saved without its note.
- **Multi-master:** if Node 1 is down, Node 2 or 3 still accepts the write by itself.
- If a node fails at the last moment (during commit), a note is still written for it on a copy that did commit.
- Changes are written as "make the row look exactly like this", so replaying a note twice is safe.

## Reads (data transparency)

| Request | Read from |
|---|---|
| Date range inside one fragment, and the app runs on that fragment | This node (local) |
| Anything else | Node 1 |
| Node 1 offline | The fragment(s), combined |

## New IDs

Each app has its own range, so two nodes never create the same `trans_id`:
Node 1: 10,000,001+ · Node 2: 20,000,001+ · Node 3: 30,000,001+ · laptop: 90,000,001+

## Limits (for the report)

- `trans_date` cannot be updated, since it decides which node stores the row.
- `failNode` / `recoverNode` only flip a switch for now. Replaying notes is Task A4.

## Check it on the real nodes

```
npm run check:a2
```
Inserts a test row, updates it, simulates Node 2 down, then deletes it and cleans up. It prints what each node holds at each step.

## Rules

- Never use MySQL's built-in replication. We code our own (FAQ #4).
- Keep the function names and inputs the same as in `docs/TASKS.md`. If one must change, tell Pair B first.
