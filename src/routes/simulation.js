// Concurrency simulation.
//  Case 1: concurrent reads            
//  Case 2: readers hold a transaction while a writer updates (shows isolation levels)
//  Case 3: concurrent writes to the same row
// If NODE1_URL / NODE2_URL / NODE3_URL are set (for example http://10.20.200.29:10029), each transaction is sent to
// THAT node's app, so it really starts on that node. If not set, they all run in this app.
const engine = require('../engineSelect');
const { beginReader } = require('./readers');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HOLD_MS = Number(process.env.CASE2_HOLD_MS || 1500); // how long the readers stay open before reading again
const fragmentOf = (date) => (Number(String(date).slice(0, 4)) < 1997 ? 2 : 3); // same rule as src/engine/router.js

async function runOp(kind, id, changes) {
  const node = engine.getCurrentNode();
  try {
    if (kind === 'read') {
      const row = await engine.getById(id);
      return row ? { ok: true, row, node } : { ok: false, error: 'Not found', node };
    }
    const r = await engine.update(id, changes || {});
    return { ok: true, row: r.row, nodesWritten: r.nodesWritten, nodesPending: r.nodesPending, node };
  } catch (e) {
    return { ok: false, error: e.message, node };
  }
}

async function runJob(job, id, t0) {
  const start = Date.now() - t0;
  const url = process.env[`NODE${job.node}_URL`];
  let out;
  try {
    if (url) {
      const res = await fetch(`${url}/api/op`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: job.kind, id, changes: job.changes }) });
      out = await res.json();
      out.via = `Node ${job.node} app`;
    } else {
      out = await runOp(job.kind, id, job.changes);
      out.via = 'this app';
    }
  } catch (e) {
    out = { ok: false, error: `Could not reach Node ${job.node} app: ${e.message}`, via: `Node ${job.node} app` };
  }
  return { label: job.label, node: job.node, via: out.via, start, end: Date.now() - t0, ok: out.ok, row: out.row, error: out.error,
    nodesWritten: out.nodesWritten, nodesPending: out.nodesPending };
}

async function copiesOf(id) {
  if (typeof engine.getFromNode !== 'function') return null;
  const out = [];
  for (const n of [1, 2, 3]) {
    try { out.push({ node: n, row: await engine.getFromNode(n, id) }); }
    catch (e) { out.push({ node: n, row: null, error: e.message }); }
  }
  return out;
}
const sameRow = (rows) => new Set(rows.map((r) => JSON.stringify([Number(r.account_id), r.type, Number(r.amount), Number(r.balance)]))).size <= 1;

// Case 2: two readers (Node 1 and the row's fragment) open a transaction and read. A writer updates the row through the
// engine while they stay open. They read again, then commit. What they see, and whether the writer waits, depends on the level.
async function runCase2(id, before, t0) {
  const level = await engine.getIsolationLevel();
  const nodes = [1, fragmentOf(before.trans_date)];
  const newBalance = Number(before.balance) + 100;
  const readers = [];
  const rStart = Date.now() - t0;
  try {
    for (const n of nodes) readers.push(await beginReader(n));
    const first = await Promise.all(readers.map((r) => r.read(id)));
    let done = false;
    const writer = runJob({ label: 'T1 update balance +100', node: nodes[1], kind: 'update', changes: { balance: newBalance } }, id, t0)
      .then((x) => { done = true; return x; });
    await sleep(HOLD_MS);
    const blocked = !done;
    const second = await Promise.all(readers.map((r) => r.read(id)));
    await Promise.all(readers.map((r) => r.end()));
    readers.length = 0;
    const rEnd = Date.now() - t0;
    const w = await writer;

    const f = first.map((x) => x && Number(x.balance));
    const s = second.map((x) => x && Number(x.balance));
    const expectBlocked = level === 'SERIALIZABLE';
    const expectStable = level === 'REPEATABLE READ' || level === 'SERIALIZABLE';
    const stable = s.every((v, i) => v === f[i]);
    const sawNew = s.every((v) => v === newBalance);
    const behaviorOk = w.ok && blocked === expectBlocked && (expectStable ? stable : sawNew);
    const expectation = `${level}: writer ${expectBlocked ? 'waits for the readers' : 'is not blocked'}; readers ${expectStable ? 'see the same value twice' : 'see the new value on the second read'}`;
    const readerLogs = nodes.map((n, i) => ({ label: `T${i + 2} reader on Node ${n}`, node: n, via: 'this app', start: rStart, end: rEnd, ok: true,
      note: `read balance ${f[i]}, then ${s[i]}` }));
    return { log: [w, ...readerLogs], isolation: { level, blocked, expectBlocked, behaviorOk, expectation, firstReads: f, secondReads: s, holdMs: HOLD_MS } };
  } finally {
    for (const r of readers) { try { await r.end(); } catch (e) { /* ignore */ } }
  }
}

async function runConcurrency({ caseNo, id, level }) {
  caseNo = Number(caseNo);
  if (level) await engine.setIsolationLevel(level);
  const before = await engine.getById(id);
  if (!before) throw new Error(`Transaction ${id} not found`);
  const t0 = Date.now();
  let log, isolation = null;
  if (caseNo === 2) {
    ({ log, isolation } = await runCase2(id, before, t0));
  } else {
    const upd = (label, node, amount) => ({ label, node, kind: 'update', changes: { amount } });
    const read = (label, node) => ({ label, node, kind: 'read' });
    const jobs = caseNo === 1 ? [read('T1 read', 1), read('T2 read', 2), read('T3 read', 3)]
      : [upd('T1 update amount = 111', 1, 111), upd('T2 update amount = 222', 2, 222), upd('T3 update amount = 333', 3, 333)];
    log = await Promise.all(jobs.map((j) => runJob(j, id, t0)));
  }
  const copies = await copiesOf(id);
  const rows = copies ? copies.filter((c) => c.row).map((c) => c.row) : [await engine.getById(id)].filter(Boolean);
  return { caseNo, level: await engine.getIsolationLevel(), before, log, isolation, copies, finalRow: rows[0] || null, consistent: rows.length > 0 && sameRow(rows) };
}

module.exports = { runOp, runConcurrency, copiesOf };
