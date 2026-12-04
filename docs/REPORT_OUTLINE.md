# MCO2 report outline (Pair B) and what to reuse from the MCO1 paper

I could only infer your MCO2 section titles from the MCO1 paper's layout. CONFIRM THEM against your
course template before writing. My guess for Sections 1 to 9:

| Sec | Guess | Who | Reuse from MCO1 |
|---|---|---|---|
| Abstract | One paragraph, 5 numbers | B | Same style as the MCO1 abstract |
| 1 | Introduction: dataset, definitions (DDB, fragmentation, replication, isolation), system overview, users | B | Dataset paragraph, "Definitions" pattern |
| 2 | Distributed DB design: 3 nodes, schema, fragmentation rule, deployment on CCS Cloud | A + B | Table of rows per node |
| 3 | Concurrency control and replication: method + results (3 cases) | A writes algorithm, B writes method/results | Test-case table style (Table A2) |
| 4 | Global failure and recovery: method + results (4 cases) | A writes algorithm, B writes method/results | Same |
| 5-6 | Testing / results and analysis | B | "Types of testing": Purpose, Process, Data, Result |
| 7 | Conclusion, limitations, lessons learned | B | MCO1 7.1 Summary, 7.2 What we learned, 7.3 Contributions |
| 8 | References | B | Chaudhuri-style ACM references |
| 9 | Declarations: 9.1 Use of GenAI, 9.2 Accountability, 9.3 Contributions | All | Copy the MCO1 structure |

## Reference numbers (test A1)
- Pair A's nodes hold a ~30,000-row sample, so the MCO1 totals (1,056,320 rows, net 197,151,288.70) no longer apply.
- Compute count, credit total, debit total (incl. VYBER) and net ONCE from node1_data.sql and record them.
  Node 2 + Node 3 must equal Node 1 on all of them.
- Compare totals, not only row counts. MCO1 noted that counts alone miss wrong signs or altered amounts.
- Write down how the sample was chosen (it must include all six years 1993 to 1998).

## Test table (B3), one row per run
| Case | Run | Setup | Expected | Actual | Pass/Fail | Notes |
Plus a consistency row after every run: N2 + N3 = N1 on count, sum(amount), net.

## GenAI declaration (9.1): keep a log as you go
MCO1 listed each task, the tool, a representative prompt, and how the output was verified.
Do the same now. Entries to start with:
- Task: page templates, mock service layer, test-runner skeleton. Tool: Claude. Verified by: running the
  app, reading the code, ... (fill in what you really did).
- The spec says replication and recovery logic must be coded by Pair A. Keep AI help on those documented
  and be ready to explain every line orally (MCO1 accountability statement 9.2).

## Limitations to state honestly (Section 7)
- Mock service until Pair A's code is wired in. Say which results come from the real nodes.
- Timings, if reported, come from one setup. Concurrency results can vary run to run, which is why each case runs 3 times.
- Only 5 of 10 `trans` columns are replicated, and the data is a ~30,000-row sample of the 1,056,320-row table.
