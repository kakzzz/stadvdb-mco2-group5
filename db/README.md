# Database (Pair A)

**To be filled in Phase 4.** This folder will hold:

| File | What it does |
|---|---|
| `schema.sql` | Creates the `trans` table (same on all 3 nodes) plus the recovery log table |
| `node1_data.sql` | About 30,000 rows (all years) |
| `node2_data.sql` | Only 1993 to 1996 rows |
| `node3_data.sql` | Only 1997 to 1998 rows |

## Fragmentation rule

Horizontal fragmentation by year of `trans_date`:
- Node 1 (Central): all rows
- Node 2: `YEAR(trans_date) <= 1996`
- Node 3: `YEAR(trans_date) >= 1997`

Node 2 and Node 3 never share a row. Together they equal Node 1.

## Source

`trans` table from the MCO1 financial dataset (`financedata`). The full dump is 112 MB and is **not** stored in Git.
