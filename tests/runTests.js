require('dotenv').config(); // load .env first (USE_MOCK, NODE_ID, PORT, DB password)
// B3: runs all 7 cases, 3 runs each, and prints a table for the report appendix.
// Uses the same service layer as the app. Set USE_MOCK=false once Pair A's real.js exists.
// Checks follow the MCO1 reconciliation idea: compare counts AND control totals, not counts alone.
const db = require('../services');
const RUNS = 3;
const ID = Number(process.env.TEST_TRANS_ID || 1017); // 1017 is a real 1996 row (Node 1 + Node 2). 1030 is a 1997 row (Node 1 + Node 3).
const results = [];

const sameValue = async () => {
  const f = await Promise.all([1, 2, 3].map((n) => db.getById(ID, { node: n })));
  const ok = f.filter((x) => x.ok);
  return ok.length > 0 && new Set(ok.map((x) => x.data.amount)).size === 1;
};
// Node 2 + Node 3 must equal Node 1 (rows and sums). Only meaningful when all nodes are up.
const invariants = async () => {
  const s = await Promise.all([1, 2, 3].map((n) => db.getNodeStats(n)));
  if (!s.every((x) => x.ok)) return false;
  const [a, b, c] = s.map((x) => x.data);
  const close = (x, y) => Math.abs(x - y) < 0.005;
  return a.count === b.count + c.count && close(a.sumAmount, b.sumAmount + c.sumAmount) && close(a.sumSigned, b.sumSigned + c.sumSigned);
};
const record = (c, run, expected, actual, pass) => results.push({ case: c, run, expected, actual, result: pass ? 'PASS' : 'FAIL' });

const cases = {
  'Concurrency 1: concurrent reads': async () => {
    const r = await Promise.all([1, 2, 3].map((n) => db.getById(ID, { node: n })));
    return { expected: 'same value on all nodes, totals intact', actual: r.map((x) => x.data && x.data.amount).join(','),
      pass: new Set(r.map((x) => x.data && x.data.amount)).size === 1 && await invariants() };
  },
  'Concurrency 2: write + reads': async () => {
    await Promise.all([db.update(ID, { amount: 700 }, { node: 2 }), db.getById(ID, { node: 1 }), db.getById(ID, { node: 3 })]);
    return { expected: 'nodes converge, N2+N3 = N1', actual: 'checked after writes', pass: await sameValue() && await invariants() };
  },
  'Concurrency 3: concurrent writes': async () => {
    await Promise.all([db.update(ID, { amount: 111 }, { node: 1 }), db.update(ID, { amount: 222 }, { node: 2 }), db.update(ID, { amount: 333 }, { node: 3 })]);
    return { expected: 'one winning value on all nodes, N2+N3 = N1', actual: 'checked after writes', pass: await sameValue() && await invariants() };
  },
  'Failure 1: replicate to central fails': async () => {
    await db.failNode(1); const w = await db.update(ID, { amount: 801 }, { node: 2 });
    const p = (await db.getPendingLog()).data.length;
    return { expected: 'write ok on Node 2, change queued for Node 1', actual: `ok=${w.ok}, pending=${p}`, pass: w.ok && p > 0 };
  },
  'Failure 2: central recovers': async () => {
    await db.recoverNode(1);
    return { expected: 'pending log empty, nodes agree, N2+N3 = N1', actual: 'checked after recover',
      pass: (await db.getPendingLog()).data.length === 0 && await sameValue() && await invariants() };
  },
  'Failure 3: replicate to Node 2/3 fails': async () => {
    await db.failNode(2); const w = await db.update(ID, { amount: 802 }, { node: 1 });
    const p = (await db.getPendingLog()).data.length;
    return { expected: 'write ok on Node 1, change queued for Node 2', actual: `ok=${w.ok}, pending=${p}`, pass: w.ok && p > 0 };
  },
  'Failure 4: Node 2/3 recovers': async () => {
    await db.recoverNode(2);
    return { expected: 'pending log empty, nodes agree, N2+N3 = N1', actual: 'checked after recover',
      pass: (await db.getPendingLog()).data.length === 0 && await sameValue() && await invariants() };
  }
};

(async () => {
  for (const [name, fn] of Object.entries(cases)) {
    for (let run = 1; run <= RUNS; run++) {
      try { const r = await fn(); record(name, run, r.expected, r.actual, r.pass); }
      catch (e) { record(name, run, 'no error', e.message, false); }
    }
  }
  console.table(results);
  require('fs').writeFileSync(`test-results-${Date.now()}.json`, JSON.stringify(results, null, 2));
})();
