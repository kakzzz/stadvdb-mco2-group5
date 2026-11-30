# Database (Pair A)

## Files

| File | What it does | Run on |
|---|---|---|
| `schema.sql` | Creates the `mco2` database, the `trans` table, and the `replication_log` table | All 3 nodes |
| `node1_data.sql` | 30,444 rows (all years) | Node 1 only |
| `node2_data.sql` | 11,472 rows (1993 to 1996) | Node 2 only |
| `node3_data.sql` | 18,972 rows (1997 to 1998) | Node 3 only |
| `verify.sql` | Counts rows so you can check the load worked | All 3 nodes |
| `extract_sample.py` | The script that made the 3 data files from the MCO1 dump | Your laptop (only if you need to rebuild) |

## The data

- **Source:** the `trans` table of the MCO1 financial dataset (about 1.05 million rows).
- **Sample:** 146 whole bank accounts picked at random (seed 5), giving 30,444 transactions. Taking whole accounts keeps each account's history and running balance realistic.
- **Columns (6):** `trans_id`, `account_id`, `trans_date`, `type`, `amount`, `balance`

## Fragmentation rule

Horizontal fragmentation by year of `trans_date`:

| Node | Rule | Rows |
|---|---|---|
| Node 1 (Central) | all rows | 30,444 |
| Node 2 | `YEAR(trans_date) <= 1996` | 11,472 |
| Node 3 | `YEAR(trans_date) >= 1997` | 18,972 |

Node 2 and Node 3 never share a row. Together they equal Node 1. Node 3 is bigger because the bank had more activity in later years.

## The replication_log table

This is our own recovery facility. When a node makes a change that must be copied to another node, it writes a row here first. If the other node is down, the row stays `PENDING`. When that node comes back, the app replays all its `PENDING` rows in order and marks them `DONE`.

## How to load (MySQL Workbench)

Do this for each node connection:

1. Open the connection (Node 1, Node 2, or Node 3).
2. **File > Open SQL Script** > `schema.sql`, then click the lightning bolt to run it.
3. **File > Open SQL Script** > that node's data file, then run it:
   - Node 1: `node1_data.sql`
   - Node 2: `node2_data.sql`
   - Node 3: `node3_data.sql`
4. **File > Open SQL Script** > `verify.sql`, run it, and check the counts.

**Warning:** `schema.sql` deletes the whole `mco2` database first. Only run it when you want a fresh start.

## Rebuilding the data files (rarely needed)

Put the MCO1 dump somewhere outside the repo (it's 112 MB), then:
```
python db/extract_sample.py path/to/MCO1_-_Dataset_financedataclean.sql
```
It always produces the same rows.
