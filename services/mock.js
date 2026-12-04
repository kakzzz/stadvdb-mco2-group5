// MOCK of the shared function list. Contract:
//   success -> { ok: true,  data: ..., node: <n> }
//   failure -> { ok: false, error: '...', node: <n> }
// Optional last arg `opts.node` lets the simulation pages target a node.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rows = [
  { trans_id: 1, account_id: 576, trans_date: '1993-01-05', type: 'Credit', amount: 1000 },
  { trans_id: 2, account_id: 576, trans_date: '1993-02-11', type: 'Debit (Withdrawal)', amount: 250 },
  { trans_id: 3, account_id: 3818, trans_date: '1994-04-10', type: 'Credit', amount: 4200 },
  { trans_id: 4, account_id: 3818, trans_date: '1994-06-22', type: 'VYBER', amount: 800 },
  { trans_id: 5, account_id: 6030, trans_date: '1995-03-03', type: 'Credit', amount: 3100 },
  { trans_id: 6, account_id: 6030, trans_date: '1996-08-17', type: 'Debit (Withdrawal)', amount: 650 },
  { trans_id: 7, account_id: 9000, trans_date: '1996-11-02', type: 'Credit', amount: 1500 },
  { trans_id: 8, account_id: 9000, trans_date: '1997-05-14', type: 'VYBER', amount: 300 },
  { trans_id: 9, account_id: 2000, trans_date: '1998-01-09', type: 'Credit', amount: 5200 },
  { trans_id: 10, account_id: 2000, trans_date: '1998-12-01', type: 'Debit (Withdrawal)', amount: 1200 }
];
// Pair A's fragmentation rule: Node 2 holds YEAR(trans_date) <= 1996, Node 3 holds >= 1997. Node 1 holds all.
const fragmentOf = (r) => (Number(String(r.trans_date || '').slice(0, 4)) <= 1996 ? 2 : 3);
// VYBER is a debit, so only 'Credit' is positive (see MCO1 paper, rule TR-01)
const signed = (r) => (r.type === 'Credit' ? r.amount : -r.amount);

// Each node has its OWN copy of its rows, so a node that misses a write really is stale until replay.
const store = { 1: new Map(), 2: new Map(), 3: new Map() };
rows.forEach((r) => { store[1].set(r.trans_id, { ...r }); store[fragmentOf(r)].set(r.trans_id, { ...r }); });
const all = () => [...store[1].values()];

const status = { 1: 'up', 2: 'up', 3: 'up' };
const pending = [];
let level = 'REPEATABLE READ';
let nextId = 11;
const FIELDS = ['account_id', 'trans_date', 'type', 'amount'];
// form posts send strings; keep only the 5 schema columns and store numbers as numbers
const clean = (src) => {
  const o = {};
  FIELDS.forEach((f) => { if (src[f] !== undefined && src[f] !== '') o[f] = src[f]; });
  if (o.account_id !== undefined) o.account_id = Number(o.account_id);
  if (o.amount !== undefined) o.amount = Number(o.amount);
  return o;
};
const nodeOf = (opts) => (opts && opts.node) || 1;
const down = (n) => status[n] === 'down' && { ok: false, error: `Node ${n} is down`, node: n };
const notStored = (n, id) => ({ ok: false, error: n === 1 ? 'Not found' : `Transaction ${id} is not stored on Node ${n}`, node: n });

// ---- simulated locking, so isolation levels behave differently ----
// Writers take an exclusive row lock (writes on the same row are serialised across nodes).
// While a writer holds the lock its new value is "dirty" (uncommitted) on every node it touches.
//   READ UNCOMMITTED -> a reader sees the dirty value
//   READ COMMITTED / REPEATABLE READ -> a reader sees the last committed value (snapshot)
//   SERIALIZABLE -> a reader waits until the writer commits, then sees the new value
const rowLock = new Map();   // id -> { tail: Promise, n: number }
const dirty = new Map();     // `${node}:${id}` -> uncommitted row
async function withRowLock(id, fn) {
  const l = rowLock.get(id) || { tail: Promise.resolve(), n: 0 };
  rowLock.set(id, l);
  l.n++;
  const run = l.tail.then(fn);
  l.tail = run.catch(() => {});
  try { return await run; } finally { l.n--; }
}
async function waitUnlocked(id) { let l; while ((l = rowLock.get(id)) && l.n > 0) await l.tail; }

// put a row on node t, or remove it if it does not belong there (null row = delete)
function applyReplica(t, id, row) {
  if (!row || (t !== 1 && fragmentOf(row) !== t)) store[t].delete(id); else store[t].set(id, { ...row });
}
// every node other than the origin that must hear about this change
function replicaTargets(origin, oldRow, newRow) {
  const t = new Set([1]);
  if (oldRow) t.add(fragmentOf(oldRow));
  if (newRow) t.add(fragmentOf(newRow));
  t.delete(origin);
  return [...t];
}
// commit on origin, then replicate; a down target gets a pending (missed write) entry instead
function commit(origin, op, id, changes, oldRow, newRow) {
  applyReplica(origin, id, newRow);
  replicaTargets(origin, oldRow, newRow).forEach((t) => {
    if (status[t] === 'down') pending.push({ target: t, origin, op, id, changes, row: newRow, at: new Date().toISOString() });
    else applyReplica(t, id, newRow);
  });
}

const SEARCH_CAP = 100;
exports.search = async (filters = {}, opts) => {
  const n = nodeOf(opts); await sleep(100);
  if (down(n)) return down(n);
  const yr = (r) => Number(r.trans_date.slice(0, 4));
  const from = filters.year_from ? Number(filters.year_from) : null;
  const to = filters.year_to ? Number(filters.year_to) : null;
  const matched = [...store[n].values()].filter((r) =>
    (!filters.trans_id || String(r.trans_id) === String(filters.trans_id)) &&
    (!filters.account_id || String(r.account_id) === String(filters.account_id)) &&
    (!filters.type || r.type === filters.type) &&
    (!filters.date_from || r.trans_date >= filters.date_from) &&
    (!filters.date_to || r.trans_date <= filters.date_to) &&
    (from === null || yr(r) >= from) && (to === null || yr(r) <= to));
  matched.sort((a, b) => a.trans_id - b.trans_id);
  return { ok: true, data: matched.slice(0, SEARCH_CAP).map((r) => ({ ...r })), total: matched.length, node: n };
};
exports.getById = async (id, opts) => {
  const n = nodeOf(opts), key = Number(id); await sleep(100);
  if (down(n)) return down(n);
  if (level === 'SERIALIZABLE') await waitUnlocked(key);
  const r = (level === 'READ UNCOMMITTED' && dirty.get(`${n}:${key}`)) || store[n].get(key);
  return r ? { ok: true, data: { ...r }, node: n } : notStored(n, key);
};
exports.insert = async (row, opts) => {
  const n = nodeOf(opts); await sleep(150);
  if (down(n)) return down(n);
  const r = { trans_id: nextId++, ...clean(row) };
  if (n !== 1 && fragmentOf(r) !== n) return { ok: false, error: `This row belongs to Node ${fragmentOf(r)}, not Node ${n}`, node: n };
  commit(n, 'insert', r.trans_id, r, null, r);
  return { ok: true, data: { ...r }, node: n };
};
exports.update = async (id, changes, opts) => {
  const n = nodeOf(opts), key = Number(id);
  if (down(n)) return down(n);
  return withRowLock(key, async () => {
    if (down(n)) return down(n);                       // node may have crashed while this write waited for the lock
    const old = store[n].get(key);
    if (!old) return notStored(n, key);
    const ch = clean(changes);
    const next = { ...old, ...ch };
    const touched = [n, ...replicaTargets(n, old, next).filter((t) => status[t] === 'up')];
    touched.forEach((t) => dirty.set(`${t}:${key}`, next));      // uncommitted until the sleep ends
    await sleep(200);
    commit(n, 'update', key, ch, old, next);
    touched.forEach((t) => dirty.delete(`${t}:${key}`));
    return { ok: true, data: { ...next }, node: n };
  });
};
exports.remove = async (id, opts) => {
  const n = nodeOf(opts), key = Number(id); await sleep(150);
  if (down(n)) return down(n);
  const old = store[n].get(key);
  if (!old) return notStored(n, key);
  commit(n, 'delete', key, {}, old, null);
  return { ok: true, data: { deleted: key }, node: n };
};
exports.getReport = async (name) => {
  await sleep(100);
  if (name === 'net-cash-flow') {
    const t = {};
    all().forEach((r) => {
      const y = r.trans_date.slice(0, 4);
      t[y] = t[y] || { n: 0, cr: 0, dr: 0 };
      t[y].n++; if (r.type === 'Credit') t[y].cr += r.amount; else t[y].dr += r.amount;
    });
    return { ok: true, node: 1, data: { columns: ['year', 'txn_count', 'total_credit', 'total_debit', 'net_cash_flow'],
      rows: Object.keys(t).sort().map((y) => [y, t[y].n, t[y].cr, t[y].dr, t[y].cr - t[y].dr]) } };
  }
  if (name === 'top-accounts') {
    const t = {};
    all().forEach((r) => { t[r.account_id] = t[r.account_id] || { n: 0, net: 0 }; t[r.account_id].n++; t[r.account_id].net += signed(r); });
    const sorted = Object.entries(t).sort((a, b) => b[1].net - a[1].net).slice(0, 10);
    return { ok: true, node: 1, data: { columns: ['rank', 'account_id', 'txn_count', 'net_cash_flow'],
      rows: sorted.map(([id, v], i) => [i + 1, id, v.n, v.net]) } };
  }
  if (name === 'transaction-mix') {
    const t = {};
    all().forEach((r) => { const k = r.type === 'Credit' ? 'Credit' : 'Debit'; t[k] = t[k] || { n: 0, sum: 0 }; t[k].n++; t[k].sum += r.amount; });
    return { ok: true, node: 1, data: { columns: ['type', 'txn_count', 'total_amount', 'avg_amount'],
      rows: Object.entries(t).map(([k, v]) => [k, v.n, v.sum, Math.round(v.sum / v.n * 100) / 100]) } };
  }
  return { ok: false, error: 'Unknown report', node: 1 };
};
exports.setIsolationLevel = async (l) => { level = l; return { ok: true, data: { level }, node: 1 }; };
exports.getIsolationLevel = () => level;
exports.failNode = async (n) => { status[Number(n)] = 'down'; return { ok: true, data: { node: n, status: 'down' } }; };
exports.recoverNode = async (n) => {
  n = Number(n);
  status[n] = 'up';
  // replay, in order, every change this node missed while it was down
  let replayed = 0;
  for (let i = 0; i < pending.length;) {
    if (pending[i].target === n) { applyReplica(n, pending[i].id, pending[i].row); pending.splice(i, 1); replayed++; } else i++;
  }
  return { ok: true, data: { node: n, status: 'up', replayed } };
};
exports.getNodeStatus = async () => ({ ok: true, data: { ...status } });
exports.getPendingLog = async () => ({ ok: true, data: pending.slice() });
// Control totals per node (like the MCO1 reconciliation: counts AND sums, not counts alone).
// Node 1 holds every row; Nodes 2 and 3 hold their fragment.
exports.getNodeStats = async (n) => {
  await sleep(50);
  if (down(n)) return down(n);
  const part = [...store[Number(n)].values()];
  const round = (x) => Math.round(x * 100) / 100;
  return { ok: true, node: Number(n), data: {
    count: part.length,
    sumAmount: round(part.reduce((a, r) => a + r.amount, 0)),
    sumSigned: round(part.reduce((a, r) => a + signed(r), 0)) } };
};
