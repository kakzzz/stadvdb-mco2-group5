const router = require('express').Router();
const db = require('../services');

const LEVELS = ['READ UNCOMMITTED', 'READ COMMITTED', 'REPEATABLE READ', 'SERIALIZABLE'];

const fragOf = (date) => (Number(String(date).slice(0, 4)) <= 1996 ? 2 : 3);   // Pair A's rule
const NODE_NAME = { 1: 'Node 1 (Central)', 2: 'Node 2 (1993–1996)', 3: 'Node 3 (1997–1998)' };

// run one operation and record when it started/finished (ms, relative to t0 later)
async function timed(label, node, op, fn) {
  const start = Date.now();
  const result = await fn();
  return { label, node, op, start, end: Date.now(), ok: result.ok, data: result.data, error: result.error };
}

// the row as each node sees it: { node, ok, row, error }
async function snapshotRow(id) {
  return Promise.all([1, 2, 3].map(async (n) => {
    const r = await db.getById(id, { node: n });
    return { node: n, ok: r.ok, row: r.ok ? r.data : null, error: r.ok ? null : r.error };
  }));
}
const holders = (snap) => snap.filter((s) => s.ok);
const agree = (snap) => new Set(holders(snap).map((s) => JSON.stringify(s.row))).size <= 1;

// MCO1-style reconciliation: Node 2 + Node 3 must equal Node 1 (counts AND sums). pass:null = skipped
async function totalsCheck() {
  const label = 'Control totals: Node 2 + Node 3 = Node 1';
  if (!db.getNodeStats) return { label, pass: null, detail: 'getNodeStats is not available' };
  const s = await Promise.all([1, 2, 3].map((n) => db.getNodeStats(n)));
  if (!s.every((x) => x.ok)) return { label, pass: null, detail: 'Skipped: a node is down' };
  const [a, b, c] = s.map((x) => x.data);
  const close = (x, y) => Math.abs(x - y) < 0.005;
  const pass = a.count === b.count + c.count && close(a.sumAmount, b.sumAmount + c.sumAmount) && close(a.sumSigned, b.sumSigned + c.sumSigned);
  return { label, pass, detail: `rows ${a.count} vs ${b.count}+${c.count}; sum(amount) ${a.sumAmount} vs ${Math.round((b.sumAmount + c.sumAmount) * 100) / 100}` };
}

// what each isolation level is allowed to show a reader that runs while a writer is uncommitted (Case 2)
const LEVEL_RULES = {
  'READ UNCOMMITTED': { allowed: ['old', 'dirty', 'new'], text: 'may read the uncommitted value (dirty read)' },
  'READ COMMITTED': { allowed: ['old', 'new'], text: 'reads committed data only: the old value until the writer commits' },
  'REPEATABLE READ': { allowed: ['old'], text: 'reads a snapshot taken before the write: the old value' },
  'SERIALIZABLE': { allowed: ['new'], text: 'waits for the writer to commit, then reads the new value' }
};

// Case 1: read-read. Case 2: write-read. Case 3: write-write.  Always Central (Node 1) + the fragment node that owns the row.
router.post('/simulate/concurrency', async (req, res) => {
  const { caseNo, id, level } = req.body;
  const c = Number(caseNo);
  if (![1, 2, 3].includes(c)) return res.status(400).json({ error: 'caseNo must be 1, 2 or 3' });
  if (level) {
    if (!LEVELS.includes(level)) return res.status(400).json({ error: 'Unknown isolation level' });
    await db.setIsolationLevel(level);
  }
  const lvl = db.getIsolationLevel();
  const before = await snapshotRow(id);
  const central = before.find((b) => b.node === 1);
  if (!central.ok) return res.status(central.error === 'Not found' ? 404 : 409).json({ error: `Node 1: ${central.error}. Case needs the row on Central.` });
  const fragNode = fragOf(central.row.trans_date);
  const frag = before.find((b) => b.node === fragNode);
  if (!frag.ok) return res.status(409).json({ error: `Node ${fragNode}: ${frag.error}. Recover it on the failure page first.` });

  const amt = Number(central.row.amount);
  const newAmt = amt + 100;
  const t0 = Date.now();
  let jobs;
  if (c === 1) {
    jobs = [
      timed('T1 read', 1, 'READ', () => db.getById(id, { node: 1 })),
      timed(`T2 read`, fragNode, 'READ', () => db.getById(id, { node: fragNode })),
      timed('T3 read (second session)', 1, 'READ', () => db.getById(id, { node: 1 }))
    ];
  } else if (c === 2) {
    jobs = [
      timed(`T1 update amount ${amt} → ${newAmt}`, 1, 'WRITE', () => db.update(id, { amount: newAmt }, { node: 1 })),
      timed('T2 read', 1, 'READ', () => db.getById(id, { node: 1 })),
      timed('T3 read', fragNode, 'READ', () => db.getById(id, { node: fragNode }))
    ];
  } else {
    jobs = [
      timed('T1 update amount = 111', 1, 'WRITE', () => db.update(id, { amount: 111 }, { node: 1 })),
      timed('T2 update amount = 222', fragNode, 'WRITE', () => db.update(id, { amount: 222 }, { node: fragNode }))
    ];
  }
  const log = (await Promise.all(jobs)).map((l) => ({ ...l, start: l.start - t0, end: l.end - t0, value: l.data ? l.data.amount : null }));
  const after = await snapshotRow(id);

  const checks = [];
  const failedOps = log.filter((l) => !l.ok);
  checks.push({ label: 'Every transaction completed', pass: failedOps.length === 0, detail: failedOps.map((l) => `${l.label}: ${l.error}`).join('; ') || `${log.length} of ${log.length} ok` });
  let summary;
  if (c === 1) {
    const vals = log.map((l) => l.value);
    checks.push({ label: 'All readers saw the same value', pass: new Set(vals).size === 1 && vals[0] === amt, detail: `readers saw ${vals.join(', ')}; row had ${amt}` });
    checks.push({ label: 'Row unchanged on every node', pass: JSON.stringify(before.map((b) => b.row)) === JSON.stringify(after.map((a) => a.row)), detail: 'Reads take no exclusive lock, so they never conflict at any isolation level.' });
    summary = 'Read–Read never conflicts: all readers get the committed value at every isolation level.';
  } else if (c === 2) {
    const w = log.find((l) => l.op === 'WRITE');
    const rule = LEVEL_RULES[lvl];
    log.filter((l) => l.op === 'READ').forEach((l) => {
      if (!l.ok) { l.observed = 'failed'; l.kind = 'failed'; return; }
      if (l.value === amt) { l.kind = 'old'; l.observed = 'old committed value'; }
      else if (l.value === newAmt) { l.kind = l.end < w.end ? 'dirty' : 'new'; l.observed = l.kind === 'dirty' ? 'DIRTY read (writer not yet committed)' : 'new committed value (after writer commit)'; }
      else { l.kind = 'other'; l.observed = 'unexpected value'; }
      l.allowed = rule.allowed.includes(l.kind);
    });
    log.filter((l) => l.op === 'READ').forEach((l) => checks.push({ label: `${l.label} on Node ${l.node}: ${l.observed}`, pass: !!l.allowed, detail: `At ${lvl} a reader ${rule.text}.` }));
    summary = `At ${lvl}, a reader ${rule.text}.`;
  } else {
    const winner = [...log].sort((a, b) => b.end - a.end)[0];
    checks.push({ label: 'Writes were serialised (no lost update)', pass: log.every((l) => l.ok) && holders(after).every((h) => h.row.amount === winner.value), detail: `Last commit: ${winner.label} (ends ${winner.end} ms). Final value on every node should be ${winner.value}.` });
    summary = 'Write–Write on the same row: the second writer waits for the first one’s lock, so the last commit wins on every node.';
  }
  checks.push({ label: `Row is identical on Node 1 and Node ${fragNode} afterwards`, pass: agree(after), detail: holders(after).map((h) => `Node ${h.node}: ${h.row.amount}`).join(' · ') });
  checks.push(await totalsCheck());

  res.json({
    caseNo: c, level: lvl, summary,
    target: { id: central.row.trans_id, trans_date: central.row.trans_date, fragment: fragNode, nodes: [1, fragNode], notInvolved: [2, 3].filter((n) => n !== fragNode) },
    before, log, after, consistent: agree(after), checks
  });
});

// where one row lives right now (used by the "Target row" panel)
router.get('/row/:id', async (req, res) => {
  const snap = await snapshotRow(req.params.id);
  const central = snap.find((s) => s.node === 1);
  res.json({ id: req.params.id, nodes: snap, fragment: central.ok ? fragOf(central.row.trans_date) : null, level: db.getIsolationLevel() });
});

// Failure cases 1-4. Each case does the crash/recover + write for you and reports what the pending log and every node look like.
router.post('/simulate/failure', async (req, res) => {
  const { caseNo, id } = req.body;
  const c = Number(caseNo);
  const amount = Number(req.body.amount);
  if (![1, 2, 3, 4].includes(c)) return res.status(400).json({ error: 'caseNo must be 1, 2, 3 or 4' });
  if (!Number.isFinite(amount) && (c === 1 || c === 3)) return res.status(400).json({ error: 'Enter a number for the new amount' });
  // find the row on any node that is up, to learn which fragment owns it
  let row = null;
  for (const n of [1, 2, 3]) { const r = await db.getById(id, { node: n }); if (r.ok) { row = r.data; break; } }
  if (!row) return res.status(404).json({ error: `Transaction ${id} was not found on any node that is up.` });
  const frag = fragOf(row.trans_date);

  const state = async () => ({ status: (await db.getNodeStatus()).data, pending: (await db.getPendingLog()).data, rows: await snapshotRow(id) });
  const before = await state();
  const steps = [], checks = [];
  const mine = (st, target) => st.pending.filter((p) => Number(p.target) === target && Number(p.id) === Number(id));
  let title, summary;

  if (c === 1) {                                   // write from Node 2/3, Central is down
    title = `Case 1: write on Node ${frag}, Central is down`;
    const f = await db.failNode(1); steps.push({ label: 'failNode(1)', ok: f.ok, detail: 'Node 1 (Central) crashed' });
    const w = await db.update(id, { amount }, { node: frag });
    steps.push({ label: `update(${id}, amount=${amount}) on Node ${frag}`, ok: w.ok, detail: w.ok ? 'Committed locally' : w.error });
    const after = await state();
    checks.push({ label: 'Node 1 is down', pass: after.status[1] === 'down', detail: `getNodeStatus() → Node 1 ${after.status[1]}` });
    checks.push({ label: `Write succeeded on Node ${frag}`, pass: w.ok, detail: w.ok ? `amount is now ${w.data.amount}` : w.error });
    checks.push({ label: 'Replication to Node 1 failed and was queued', pass: mine(after, 1).length > mine(before, 1).length, detail: `${mine(after, 1).length} change(s) for Node 1 in getPendingLog()` });
    summary = 'Central is unreachable, so the fragment node keeps the write and the change waits in the pending log.';
    return res.json({ caseNo: c, title, summary, steps, checks, before, after, fragment: frag, ok: checks.every((k) => k.pass !== false) });
  }
  if (c === 2) {                                   // Central recovers
    title = 'Case 2: Central recovers and replays missed writes';
    const queued = mine(before, 1).length;
    const r = await db.recoverNode(1);
    steps.push({ label: 'recoverNode(1)', ok: r.ok, detail: r.ok ? `${r.data.replayed} change(s) replayed` : r.error });
    const after = await state();
    checks.push({ label: 'There was something to replay', pass: queued > 0, detail: queued ? `${queued} change(s) were queued for Node 1` : 'Nothing was queued for this row. Run Case 1 first.' });
    checks.push({ label: 'Node 1 is up', pass: after.status[1] === 'up', detail: `getNodeStatus() → Node 1 ${after.status[1]}` });
    checks.push({ label: 'Pending log is empty for Node 1', pass: after.pending.filter((p) => Number(p.target) === 1).length === 0, detail: `${after.pending.length} change(s) left in total` });
    checks.push({ label: `Row is identical on Node 1 and Node ${frag}`, pass: agree(after.rows), detail: holders(after.rows).map((h) => `Node ${h.node}: ${h.row.amount}`).join(' · ') });
    checks.push(await totalsCheck());
    summary = 'Node 1 comes back, receives the writes it missed, and matches its fragment node again.';
    return res.json({ caseNo: c, title, summary, steps, checks, before, after, fragment: frag, ok: checks.every((k) => k.pass !== false) });
  }
  if (c === 3) {                                   // write from Central, Node 2/3 is down
    title = `Case 3: write on Central, Node ${frag} is down`;
    const f = await db.failNode(frag); steps.push({ label: `failNode(${frag})`, ok: f.ok, detail: `Node ${frag} crashed` });
    const w = await db.update(id, { amount }, { node: 1 });
    steps.push({ label: `update(${id}, amount=${amount}) on Node 1`, ok: w.ok, detail: w.ok ? 'Committed on Central' : w.error });
    const after = await state();
    checks.push({ label: `Node ${frag} is down`, pass: after.status[frag] === 'down', detail: `getNodeStatus() → Node ${frag} ${after.status[frag]}` });
    checks.push({ label: 'Write succeeded on Node 1', pass: w.ok, detail: w.ok ? `amount is now ${w.data.amount}` : w.error });
    checks.push({ label: `Replication to Node ${frag} failed and was queued`, pass: mine(after, frag).length > mine(before, frag).length, detail: `${mine(after, frag).length} change(s) for Node ${frag} in getPendingLog()` });
    summary = `Node ${frag} is unreachable, so Central keeps the write and the change waits in the pending log.`;
    return res.json({ caseNo: c, title, summary, steps, checks, before, after, fragment: frag, ok: checks.every((k) => k.pass !== false) });
  }
  title = `Case 4: Node ${frag} recovers and replays missed writes`;   // c === 4
  const queued = mine(before, frag).length;
  const r = await db.recoverNode(frag);
  steps.push({ label: `recoverNode(${frag})`, ok: r.ok, detail: r.ok ? `${r.data.replayed} change(s) replayed` : r.error });
  const after = await state();
  checks.push({ label: 'There was something to replay', pass: queued > 0, detail: queued ? `${queued} change(s) were queued for Node ${frag}` : 'Nothing was queued for this row. Run Case 3 first.' });
  checks.push({ label: `Node ${frag} is up`, pass: after.status[frag] === 'up', detail: `getNodeStatus() → Node ${frag} ${after.status[frag]}` });
  checks.push({ label: `Pending log is empty for Node ${frag}`, pass: after.pending.filter((p) => Number(p.target) === frag).length === 0, detail: `${after.pending.length} change(s) left in total` });
  checks.push({ label: `Row is identical on Node 1 and Node ${frag}`, pass: agree(after.rows), detail: holders(after.rows).map((h) => `Node ${h.node}: ${h.row.amount}`).join(' · ') });
  checks.push(await totalsCheck());
  summary = `Node ${frag} comes back, receives the writes it missed, and matches Central again.`;
  res.json({ caseNo: c, title, summary, steps, checks, before, after, fragment: frag, ok: checks.every((k) => k.pass !== false) });
});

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
// write against a specific node (the failure page uses this to create missed writes)
router.post('/write', async (req, res) => {
  const { node, id, amount } = req.body;
  res.json(await db.update(id, { amount: Number(amount) }, { node: Number(node) }));
});

module.exports = router;
