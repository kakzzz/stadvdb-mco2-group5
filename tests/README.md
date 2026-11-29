# Tests (Pair B)

Each case must run **at least 3 times**, with results logged. The final test script follows the CSSWENG / STSWENG test script format and becomes `STADVDB-MCO2-Group5-Test.pdf` (also in the report's Appendix).

## Cases to cover (7 total)

### Concurrency (Step 3)
| ID | Case |
|---|---|
| C1 | 2+ nodes **read** the same row at the same time |
| C2 | 1 node **writes** (update/delete) while others **read** the same row |
| C3 | 2+ nodes **write** the same row at the same time |

Run each one under each isolation level you test, so you can justify the final choice.

### Failure and recovery (Step 4)
| ID | Case |
|---|---|
| R1 | Copying a write from Node 2/3 to Node 1 fails |
| R2 | Node 1 comes back online after missing writes |
| R3 | Copying a write from Node 1 to Node 2/3 fails |
| R4 | Node 2/3 comes back online after missing writes |

## Results template (one row per run)

| Test ID | Run # | Isolation level | Steps | Expected result | Actual result | Pass/Fail | Notes |
|---|---|---|---|---|---|---|---|
| C1 | 1 | READ COMMITTED | ... | ... | ... | ... | ... |
