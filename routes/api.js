const router = require('express').Router();
const db = require('../services');

const LEVELS = ['READ UNCOMMITTED', 'READ COMMITTED', 'REPEATABLE READ', 'SERIALIZABLE'];

// Pair A's fragmentation rule: Node 2 = YEAR <= 1996, Node 3 = YEAR >= 1997. Node 1 holds everything.
const homeOf = (row) => (Number(String(row.trans_date).slice(0, 4)) <= 1996 ? 2 : 3);
const SAME = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// run one operation and record when it started/finished
async function timed(label, node, fn) {
  const start = Date.now();
  const result = await fn();
  return { label, node, start, end: Date.now(), ok: result.ok, data: result.data, error: result.error };
}

// Find the row and its home fragment. Tries Node 1 first, then the fragment nodes (Node 1 may be down).
async function locate(id) {
  for (const n of [1, 2, 3]) {
    const r = await db.getById(id, { node: n });
    if (r.ok) return { row: r.data, home: homeOf(r.data), via: n };
  }
  return null;
}

// The row as stored on each node. A node outside the row's fragment does not hold it.
async function copies(id, home) {
  const status = (await db.getNodeStatus()).data;
  const out = [];
  for (const n of [1, 2, 3]) {
    if (n !== 1 && n !== home) { out.push({ node: n, holds: false }); continue; }
    if (status[n] === 'down') { out.push({ node: n, holds: true, ok: false, down: true, error: `Node ${n} is down` }); continue; }
    const r = await db.getById(id, { node: n });
    out.push({ node: n, holds: true, ok: r.ok, row: r.data, error: r.error });
  }
  return out;
}

// Consistency verification. pass: true / false / null (null = could not check, a node is down)
async function verify(cps, allowedAmounts) {
  const checks = [];
  const live = cps.filter((c) => c.holds && c.ok);
  const missing = cps.filter((c) => c.holds && !c.ok).map((c) => c.node);
  if (missing.length) {
    checks.push({ name: 'Copies agree', pass: null, detail: `skipped: Node ${missing.join(', ')} unavailable` });
  } else {
    const same = live.every((c) => SAME(c.row, live[0].row));
    checks.push({ name: 'Copies agree', pass: same,
      detail: same ? `Node ${live.map((c) => c.node).join(' and ')} hold identical rows` : 'copies differ between nodes' });
  }
  if (allowedAmounts && live.length) {
    const ok = live.every((c) => allowedAmounts.includes(Number(c.row.amount)));
    checks.push({ name: 'Final value is a legal outcome', pass: ok,
      detail: `amount ${live.map((c) => c.row.amount).join(' / ')}; allowed: ${allowedAmounts.join(' or ')}` });
  }
  const s = await Promise.all([1, 2, 3].map((n) => db.getNodeStats(n)));
  if (s.every((x) => x.ok)) {
    const [a, b, c] = s.map((x) => x.data);
    const close = (x, y) => Math.abs(x - y) < 0.005;
    const pass = a.count === b.count + c.count && close(a.sumAmount, b.sumAmount + c.sumAmount) && close(a.sumSigned, b.sumSigned + c.sumSigned);
    checks.push({ name: 'Node 2 + Node 3 = Node 1 (rows and sums)', pass,
      detail: `N1 ${a.count} rows / ${a.sumAmount}; N2+N3 ${b.count + c.count} rows / ${Math.round((b.sumAmount + c.sumAmount) * 100) / 100}` });
  } else {
    checks.push({ name: 'Node 2 + Node 3 = Node 1 (rows and sums)', pass: null, detail: 'skipped: a node is down' });
  }
  return checks;
}

const pendingFor = async (n) => (await db.getPendingLog()).data.filter((p) => Number(p.target) === Number(n)).length;

// ---------- Step 3: concurrency ----------
// Case 1: all read. Case 2: one writes, others read. Case 3: all write.
// Only Node 1 and the row's home fragment hold the row, so transactions run on those two nodes.
router.post('/simulate/concurrency', async (req, res) => {
  const { caseNo, id, level } = req.body;
  if (level) {
    if (!LEVELS.includes(level)) return res.status(400).json({ error: 'Unknown isolation level' });
    await db.setIsolationLevel(level);
  }
  const found = await locate(id);
  if (!found) return res.status(404).json({ error: `Transaction ${id} not found on any available node` });
  const { row, home } = found;
  const base = Number(row.amount);
  const c = Number(caseNo);
  const before = await copies(id, home);
  const t0 = Date.now();
  let jobs, allowed, plan;
  if (c === 1) {
    plan = 'Three transactions read the same row at the same time. No data changes.';
    allowed = [base];
    jobs = [timed(`T1 read`, home, () => db.getById(id, { node: home })), timed('T2 read', 1, () => db.getById(id, { node: 1 })), timed('T3 read', home, () => db.getById(id, { node: home }))];
  } else if (c === 2) {
    plan = `T1 adds 100 to the amount on Node ${home} while T2 and T3 read the same row.`;
    allowed = [base + 100];
    jobs = [timed(`T1 write amount ${base} → ${base + 100}`, home, () => db.update(id, { amount: base + 100 }, { node: home })),
      timed('T2 read', 1, () => db.getById(id, { node: 1 })), timed('T3 read', home, () => db.getById(id, { node: home }))];
  } else if (c === 3) {
    plan = `Three transactions write different amounts to the same row at the same time (Node 1 and Node ${home}). Exactly one value must win everywhere.`;
    allowed = [111, 222, 333];
    jobs = [timed('T1 write amount=111', 1, () => db.update(id, { amount: 111 }, { node: 1 })),
      timed('T2 write amount=222', home, () => db.update(id, { amount: 222 }, { node: home })),
      timed('T3 write amount=333', home, () => db.update(id, { amount: 333 }, { node: home }))];
  } else return res.status(400).json({ error: 'caseNo must be 1, 2 or 3' });

  const log = (await Promise.all(jobs)).map((l) => ({ ...l, start: l.start - t0, end: l.end - t0 }));
  if (c === 2) log.forEach((l) => { if (l.label.endsWith('read') && l.ok) l.sees = Number(l.data.amount) === base ? 'old value' : 'new value'; });
  const elapsed = Math.max(...log.map((l) => l.end));
  const after = await copies(id, home);
  const checks = await verify(after, allowed);
  checks.push({ name: 'All transactions completed', pass: log.every((l) => l.ok), detail: log.every((l) => l.ok) ? `${log.length} of ${log.length} succeeded` : log.filter((l) => !l.ok).map((l) => `${l.label}: ${l.error}`).join('; ') });
  res.json({ caseNo: c, level: db.getIsolationLevel(), id: Number(id), home, plan, before, log, after, elapsed, checks,
    consistent: checks.every((k) => k.pass !== false) });
});

// ---------- shared status / controls ----------
router.get('/status', async (req, res) => res.json({
  status: (await db.getNodeStatus()).data,
  pending: (await db.getPendingLog()).data,
  level: db.getIsolationLevel()
}));
router.post('/node/:n/fail', async (req, res) => res.json(await db.failNode(Number(req.params.n))));
router.post('/node/:n/recover', async (req, res) => res.json(await db.recoverNode(Number(req.params.n))));
router.post('/isolation', async (req, res) => {
  if (!LEVELS.includes(req.body.level)) return res.status(400).json({ ok: false, error: 'Unknown level' });
  res.json(await db.setIsolationLevel(req.body.level));
});
// the row on every node that should hold it (used by both simulation pages)
router.get('/row/:id', async (req, res) => {
  const found = await locate(req.params.id);
  if (!found) return res.status(404).json({ ok: false, error: `Transaction ${req.params.id} not found on any available node` });
  res.json({ ok: true, id: Number(req.params.id), home: found.home, copies: await copies(req.params.id, found.home) });
});
// write against a specific node (kept for ad-hoc writes on the failure page)
router.post('/write', async (req, res) => {
  const { node, id, amount } = req.body;
  res.json(await db.update(id, { amount: Number(amount) }, { node: Number(node) }));
});
// bring every node back up (replays whatever each one missed)
router.post('/reset', async (req, res) => {
  const status = (await db.getNodeStatus()).data;
  const done = [];
  for (const n of [1, 2, 3]) if (status[n] === 'down') done.push((await db.recoverNode(n)).data);
  res.json({ ok: true, recovered: done });
});

// ---------- Step 4: failure and recovery, one button per case ----------
router.post('/failure/case', async (req, res) => {
  const { caseNo, id, amount } = req.body;
  const c = Number(caseNo);
  const found = await locate(id);
  if (!found) return res.status(404).json({ error: `Transaction ${id} not found on any available node` });
  const { home } = found;
  const status = (await db.getNodeStatus()).data;
  const steps = [];
  const step = (text, ok = true) => steps.push({ text, ok });
  const amt = Number(amount);
  let expected, checks = [], replayed = null;
  const pendBefore = (await db.getPendingLog()).data.length;

  if (c === 1) {                                   // fail central, write on the row's fragment node
    expected = `Write succeeds on Node ${home}; the change for Node 1 is queued in the pending log.`;
    if (status[home] === 'down') return res.status(409).json({ error: `Node ${home} is down. Recover it first (Case 4).` });
    if (status[1] === 'up') { await db.failNode(1); step('Crashed Node 1 (Central)'); } else step('Node 1 was already down');
    const q0 = await pendingFor(1);
    const w = await db.update(id, { amount: amt }, { node: home });
    step(w.ok ? `Wrote amount=${amt} on Node ${home}` : `Write on Node ${home} failed: ${w.error}`, w.ok);
    const q1 = await pendingFor(1);
    checks.push({ name: `Write committed on Node ${home}`, pass: w.ok, detail: w.ok ? 'user was not blocked by the crashed central node' : w.error });
    checks.push({ name: 'Change queued for Node 1', pass: q1 > q0, detail: `pending for Node 1: ${q0} → ${q1}` });
  } else if (c === 2) {                            // recover central, replay
    expected = 'Node 1 comes back, replays every missed write, the pending log for Node 1 empties and all copies agree.';
    if (status[1] === 'up') step('Node 1 was already up (nothing to recover; run Case 1 first)');
    const q0 = await pendingFor(1);
    const r = await db.recoverNode(1);
    replayed = r.data ? r.data.replayed : null;
    step(r.ok ? `Recovered Node 1, replayed ${replayed} missed change(s)` : `Recovery failed: ${r.error}`, r.ok);
    const q1 = await pendingFor(1);
    checks.push({ name: 'Node 1 is UP', pass: r.ok, detail: r.ok ? 'status up' : r.error });
    checks.push({ name: 'Pending log for Node 1 is empty', pass: q1 === 0, detail: `pending for Node 1: ${q0} → ${q1}` });
  } else if (c === 3) {                            // fail fragment node, write on central
    expected = `Write succeeds on Node 1; the change for Node ${home} is queued in the pending log.`;
    if (status[1] === 'down') return res.status(409).json({ error: 'Node 1 is down. Recover it first (Case 2).' });
    if (status[home] === 'up') { await db.failNode(home); step(`Crashed Node ${home}`); } else step(`Node ${home} was already down`);
    const q0 = await pendingFor(home);
    const w = await db.update(id, { amount: amt }, { node: 1 });
    step(w.ok ? `Wrote amount=${amt} on Node 1` : `Write on Node 1 failed: ${w.error}`, w.ok);
    const q1 = await pendingFor(home);
    checks.push({ name: 'Write committed on Node 1', pass: w.ok, detail: w.ok ? 'central kept serving writes while the fragment node was down' : w.error });
    checks.push({ name: `Change queued for Node ${home}`, pass: q1 > q0, detail: `pending for Node ${home}: ${q0} → ${q1}` });
  } else if (c === 4) {                            // recover fragment node, replay
    expected = `Node ${home} comes back, replays every missed write, the pending log for Node ${home} empties and all copies agree.`;
    if (status[home] === 'up') step(`Node ${home} was already up (nothing to recover; run Case 3 first)`);
    const q0 = await pendingFor(home);
    const r = await db.recoverNode(home);
    replayed = r.data ? r.data.replayed : null;
    step(r.ok ? `Recovered Node ${home}, replayed ${replayed} missed change(s)` : `Recovery failed: ${r.error}`, r.ok);
    const q1 = await pendingFor(home);
    checks.push({ name: `Node ${home} is UP`, pass: r.ok, detail: r.ok ? 'status up' : r.error });
    checks.push({ name: `Pending log for Node ${home} is empty`, pass: q1 === 0, detail: `pending for Node ${home}: ${q0} → ${q1}` });
  } else return res.status(400).json({ error: 'caseNo must be 1 to 4' });

  const cps = await copies(id, home);
  checks.push(...await verify(cps));
  const pendAfter = (await db.getPendingLog()).data.length;
  res.json({ caseNo: c, id: Number(id), home, expected, steps, checks, replayed, copies: cps, pendBefore, pendAfter,
    consistent: checks.every((k) => k.pass !== false) });
});

module.exports = router;
