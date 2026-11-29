# Task Plan

**Report due:** Sat, Dec 5, 8:00 AM · **Presentation:** Dec 5 to 10

**Data:** `trans` table, about 30,000 rows, 6 columns (`trans_id`, `account_id`, `trans_date`, `type`, `amount`, `balance`)
**Split:** Node 1 = all rows · Node 2 = 1993 to 1996 · Node 3 = 1997 to 1998

## Pair A: The Engine (Lanz + Aaron)

| Task | Done when |
|---|---|
| A1. Data and schema | `trans` exists on all 3 nodes; Node 2 rows + Node 3 rows = Node 1 rows |
| A2. Sharding and replication | An insert/update on any node shows up on the correct other node |
| A3. Concurrency | Transactions use locks; isolation level can be switched from the app |
| A4. Failure and recovery | A node can be marked "down"; missed changes are logged and replayed when it comes back |
| A5. Deployment | App opens at all 3 URLs (ports 10028, 10029, 10030) |
| Report | Algorithm write-ups: Section 3 (update strategy) and Section 4 (recovery strategy) |

## Pair B: The App and the Proof (Sofia + Alliyah)

| Task | Done when |
|---|---|
| B1. Web pages | Search/view, insert, update, delete, 2 to 3 text reports, and "which node am I on" all work |
| B2. Simulation pages | One page runs the 3 concurrency cases; buttons crash/recover nodes for the 4 failure cases |
| B3. Testing | All 7 cases run 3 times each, results logged in `tests/` |
| B4. Report | All other sections, ACM template, 4 to 10 pages |
| B5. Slides | 20-minute deck plus script |

## Shared function list

Pair A builds these in `src/engine/index.js`. Pair B only calls them. Right now they return **fake data**, so Pair B can build pages before the real logic is done.

| Function | What it does |
|---|---|
| `search(filters)` | Find transactions from whichever node has them |
| `getById(id)` | Get one transaction |
| `insert(row)` | Add a transaction to the right node(s) |
| `update(id, changes)` | Change a transaction on the right node(s) |
| `remove(id)` | Delete a transaction on the right node(s) |
| `getReport(name)` | Data for one text report |
| `setIsolationLevel(level)` / `getIsolationLevel()` | Switch between the 4 isolation levels |
| `failNode(n)` / `recoverNode(n)` | Fake a node going down or coming back |
| `getNodeStatus()` | Which nodes are up or down |
| `getPendingLog()` | Changes waiting to be replayed |

**If a function needs to change, tell the other pair first.**

## Schedule

| Day | Pair A | Pair B |
|---|---|---|
| Mon 11/30 | Agree on functions, then A1 | Agree on functions, page layouts, report Intro |
| Tue 12/1 | A2 | B1 |
| Wed 12/2 | A3 + A4 | B2 + test script draft |
| Thu 12/3 | A5 + bug fixes | B3 (run all tests 3x) |
| Fri 12/4 | Algorithm write-ups | Finish report and slides; **whole group review** |
| Sat 12/5 | **Submit by 8:00 AM** | |

## Final deliverables checklist

- [ ] `STADVDB-MCO2-Group5-Report.pdf` (Canvas assignment page, TurnItIn)
- [ ] `STADVDB-MCO2-Group5-Slides.pdf` (Canvas assignment page)
- [ ] `STADVDB-MCO2-Group5-Code.zip` (MCO2 Supplementary Materials)
- [ ] `STADVDB-MCO2-Group5-Test.pdf` (MCO2 Supplementary Materials)
- [ ] `STADVDB-MCO2-Group5-AI.pdf` (MCO2 Supplementary Materials)
- [ ] App running on all 3 nodes on demo day
