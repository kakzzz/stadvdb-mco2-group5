// B3: runs all 7 cases (3 concurrency + 4 failure/recovery), 3 runs each, and prints a table for the appendix.
//   node tests/runCases.js                       -> fake engine, no database
//   TEST_ISOLATION=ALL node tests/runCases.js    -> run the concurrency cases at all 4 isolation levels (for the report)
//   USE_ENGINE=true TEST_TRANS_ID=<id> node tests/runCases.js   -> Pair A's engine on the REAL nodes (writes data!)
// Checks follow the MCO1 idea: compare values and control totals, not just success messages.
try { require('dotenv').config(); } catch (e) { /* dotenv is in package.json; optional here */ }
const path = require('path');
const fs = require('fs');
const engine = require('../src/engineSelect');
const { runConcurrency } = require('../src/routes/simulation');

const RUNS = 3;
const ID = Number(process.env.TEST_TRANS_ID || 1);
const LEVELS = process.env.TEST_ISOLATION === 'ALL' ? [...engine.ISOLATION_LEVELS] : [process.env.TEST_ISOLATION || 'REPEATABLE READ'];
const results = [];
const fragmentOf = (row) => (Number(row.trans_date.slice(0, 4)) <= 1996 ? 2 : 3);
const bump = () => 100 + Math.floor(Math.random() * 900);

async function totalsMatch() {
  if (typeof engine.getNodeStats !== 'function') return { ok: true, note: 'totals n/a' };
  const [a, b, c] = await Promise.all([1, 2, 3].map((n) => engine.getNodeStats(n)));
  const n23 = Number(b.count) + Number(c.count);
  const ok = Number(a.count) === n23 && Math.abs(Number(a.sumAmount) - (Number(b.sumAmount) + Number(c.sumAmount))) < 0.005;
  return { ok, note: `N1=${a.count}, N2+N3=${n23}` };
}
async function copiesAgree() {
  if (typeof engine.getFromNode !== 'function') return true;
  const row = await engine.getById(ID);
  const [x, y] = await Promise.all([engine.getFromNode(1, ID), engine.getFromNode(fragmentOf(row), ID)]);
  return !!x && !!y && Number(x.amount) === Number(y.amount) && Number(x.balance) === Number(y.balance);
}

const concurrency = (caseNo, level) => async () => {
  const r = await runConcurrency({ caseNo, id: ID, level });
  const t = await totalsMatch();
  const iso = r.isolation ? `; writer ${r.isolation.blocked ? 'blocked' : 'not blocked'}, readers ${r.isolation.firstReads}->${r.isolation.secondReads}` : '';
  return { expected: (r.isolation ? r.isolation.expectation + '; ' : '') + 'copies agree, N2+N3 = N1',
    actual: `final amount ${r.finalRow && r.finalRow.amount}; ${r.log.map((l) => (l.ok ? 'ok' : 'FAIL')).join('/')}${iso}; ${t.note}`,
    pass: r.consistent && r.log.every((l) => l.ok) && t.ok && (!r.isolation || r.isolation.behaviorOk) };
};
const names = ['', 'Concurrency 1: concurrent reads', 'Concurrency 2: write + open readers', 'Concurrency 3: concurrent writes'];
const cases = {};
for (const level of LEVELS) for (const n of [1, 2, 3]) cases[`${names[n]}${LEVELS.length > 1 ? ` [${level}]` : ''}`] = concurrency(n, level);
Object.assign(cases, {
  'Failure 1: replication to central fails': async () => {
    await engine.failNode(1);
    const r = await engine.update(ID, { amount: bump() });
    return { expected: 'write succeeds on the fragment; Node 1 copy queued',
      actual: `written ${r.nodesWritten}; pending ${r.nodesPending}`, pass: r.nodesPending.includes(1) && r.nodesWritten.length > 0 };
  },
  'Failure 2: central recovers': async () => {
    const r = await engine.recoverNode(1);
    const t = await totalsMatch();
    return { expected: 'missed write replayed; copies agree; N2+N3 = N1',
      actual: `replayed ${r.replayed}; pending left ${r.pendingRemaining}; ${t.note}`, pass: r.pendingRemaining === 0 && await copiesAgree() && t.ok };
  },
  'Failure 3: replication to Node 2/3 fails': async () => {
    const frag = fragmentOf(await engine.getById(ID));
    await engine.failNode(frag);
    const r = await engine.update(ID, { amount: bump() });
    return { expected: `write succeeds on Node 1; Node ${frag} copy queued`,
      actual: `written ${r.nodesWritten}; pending ${r.nodesPending}`, pass: r.nodesPending.includes(frag) && r.nodesWritten.includes(1) };
  },
  'Failure 4: Node 2/3 recovers': async () => {
    const frag = fragmentOf(await engine.getById(ID));
    const r = await engine.recoverNode(frag);
    const t = await totalsMatch();
    return { expected: 'missed write replayed; copies agree; N2+N3 = N1',
      actual: `replayed ${r.replayed}; pending left ${r.pendingRemaining}; ${t.note}`, pass: r.pendingRemaining === 0 && await copiesAgree() && t.ok };
  }
});

(async () => {
  if (!(await engine.getById(ID))) throw new Error(`TEST_TRANS_ID ${ID} does not exist. Set TEST_TRANS_ID to an existing transaction.`);
  for (let run = 1; run <= RUNS; run++) {
    for (const [name, fn] of Object.entries(cases)) {
      try { const r = await fn(); results.push({ case: name, run, expected: r.expected, actual: r.actual, result: r.pass ? 'PASS' : 'FAIL' }); }
      catch (e) { results.push({ case: name, run, expected: 'no error', actual: e.message, result: 'FAIL' }); }
    }
  }
  for (const n of [1, 2, 3]) { try { await engine.recoverNode(n); } catch (e) { /* leave nodes up */ } }
  results.sort((a, b) => a.case.localeCompare(b.case) || a.run - b.run);
  console.table(results);
  fs.writeFileSync(path.join(__dirname, `results-${Date.now()}.json`), JSON.stringify(results, null, 2));
  process.exit(results.some((r) => r.result === 'FAIL') ? 1 : 0);
})().catch((e) => { console.error(e.message); process.exit(1); });
