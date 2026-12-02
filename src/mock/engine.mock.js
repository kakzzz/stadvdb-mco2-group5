// FAKE engine:
//   search -> array of rows       getById -> row or null       insert/update/remove -> { ok, trans_id, ..., nodesWritten, nodesPending }
//   getReport -> { name, title, sourceNodes, rows: [{label, ...}] }     failures THROW an Error
// It keeps one separate "database" per node, so a node that is down really misses writes until recoverNode().
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = ['Credit', 'Debit (Withdrawal)', 'VYBER'];
const ISOLATION_LEVELS = ['READ UNCOMMITTED', 'READ COMMITTED', 'REPEATABLE READ', 'SERIALIZABLE'];
const seed = [
  [1, 576, '1993-01-05', 'Credit', 1000, 1000], [2, 576, '1993-02-11', 'Debit (Withdrawal)', 250, 750],
  [3, 3818, '1994-04-10', 'Credit', 4200, 4200], [4, 3818, '1994-06-22', 'VYBER', 800, 3400],
  [5, 6030, '1995-03-03', 'Credit', 3100, 3100], [6, 6030, '1996-08-17', 'Debit (Withdrawal)', 650, 2450],
  [7, 9000, '1996-11-02', 'Credit', 1500, 1500], [8, 9000, '1997-05-14', 'VYBER', 300, 1200],
  [9, 2000, '1998-01-09', 'Credit', 5200, 5200], [10, 2000, '1998-12-01', 'Debit (Withdrawal)', 1200, 4000]
].map(([trans_id, account_id, trans_date, type, amount, balance]) => ({ trans_id, account_id, trans_date, type, amount, balance }));

const copiesFor = (date) => [1, Number(date.slice(0, 4)) <= 1996 ? 2 : 3]; // Node 1 + its fragment
const stores = { 1: new Map(), 2: new Map(), 3: new Map() };
seed.forEach((r) => copiesFor(r.trans_date).forEach((n) => stores[n].set(r.trans_id, { ...r })));
const status = { 1: 'up', 2: 'up', 3: 'up' };
const pendingLog = [];
let level = 'REPEATABLE READ';
let nextId = 90000001;
let nextLog = 1;
const locks = new Map(); // one lock per trans_id, so concurrent writes take turns
const serialReaders = new Map(); // trans_id -> number of open SERIALIZABLE readers (they block writers)

const withLock = async (id, fn) => {
  const prev = locks.get(id) || Promise.resolve();
  let release; const mine = new Promise((r) => { release = r; });
  locks.set(id, prev.then(() => mine));
  await prev;
  try { return await fn(); } finally { release(); }
};
const up = (n) => status[n] === 'up';

function validateRow(row) {
  if (!row.trans_date || !/^\d{4}-\d{2}-\d{2}$/.test(row.trans_date)) throw new Error('trans_date must be YYYY-MM-DD');
  if (!TYPES.includes(row.type)) throw new Error('type must be one of: ' + TYPES.join(', '));
  for (const k of ['account_id', 'amount', 'balance']) {
    if (row[k] === undefined || row[k] === '' || isNaN(Number(row[k]))) throw new Error(`${k} must be a number`);
  }
}
// rows visible to a read: Node 1 if up, else the fragments combined
function visibleRows() {
  if (up(1)) return { nodes: [1], rows: [...stores[1].values()] };
  if (up(2) && up(3)) return { nodes: [2, 3], rows: [...stores[2].values(), ...stores[3].values()] };
  throw new Error('Data not available: Node 1 and a fragment are both offline');
}
// apply a change on every online copy, log PENDING for offline copies (Pair A's 6-step write, simplified)
function replicate(op, copies, transId, row) {
  const online = copies.filter(up);
  if (online.length === 0) throw new Error(`No node available (tried Nodes ${copies.join(', ')})`);
  const offline = copies.filter((n) => !up(n));
  online.forEach((n) => (op === 'DELETE' ? stores[n].delete(transId) : stores[n].set(transId, { ...row })));
  offline.forEach((n) => pendingLog.push({ log_id: nextLog++, txn_id: `mock-${Date.now()}`, target_node: n, operation: op,
    trans_id: transId, row_data: row ? { ...row } : null, status: 'PENDING', created_at: new Date().toISOString(), applied_at: null, stored_on: online[0] }));
  return { written: online, pending: offline };
}

exports.ISOLATION_LEVELS = ISOLATION_LEVELS;
exports.TYPES = TYPES;

exports.search = async (filters = {}) => {
  await sleep(100);
  const { rows } = visibleRows();
  const limit = Math.min(Number(filters.limit) || 50, 500);
  return rows.filter((r) =>
    (!filters.trans_id || r.trans_id === Number(filters.trans_id)) &&
    (!filters.account_id || r.account_id === Number(filters.account_id)) &&
    (!filters.type || r.type === filters.type) &&
    (!filters.from_date || r.trans_date >= filters.from_date) &&
    (!filters.to_date || r.trans_date <= filters.to_date))
    .sort((a, b) => a.trans_date.localeCompare(b.trans_date) || a.trans_id - b.trans_id).slice(0, limit).map((r) => ({ ...r }));
};
exports.getById = async (id) => {
  await sleep(100);
  id = Number(id);
  for (const n of [1, 2, 3]) if (up(n) && stores[n].has(id)) return { ...stores[n].get(id) };
  return null;
};
exports.insert = async (row) => {
  validateRow(row); await sleep(150);
  const r = { trans_id: nextId++, account_id: Number(row.account_id), trans_date: row.trans_date, type: row.type, amount: Number(row.amount), balance: Number(row.balance) };
  const res = replicate('INSERT', copiesFor(r.trans_date), r.trans_id, r);
  return { ok: true, trans_id: r.trans_id, nodesWritten: res.written, nodesPending: res.pending };
};
exports.update = async (id, changes) => {
  const existing = await exports.getById(id);
  if (!existing) throw new Error(`Transaction ${id} not found`);
  if (changes.trans_date && changes.trans_date !== existing.trans_date) throw new Error('trans_date cannot be changed (it decides which node stores the row)');
  return withLock(existing.trans_id, async () => {
    await sleep(200);
    while (level === 'SERIALIZABLE' && (serialReaders.get(existing.trans_id) || 0) > 0) await sleep(50); // wait for readers
    const current = [1, 2, 3].filter(up).map((n) => stores[n].get(existing.trans_id)).find(Boolean) || existing; // locked, fresh row
    const row = { ...current };
    for (const k of ['account_id', 'type', 'amount', 'balance']) {
      if (changes[k] !== undefined && changes[k] !== '') row[k] = k === 'type' ? changes[k] : Number(changes[k]);
    }
    validateRow(row);
    const res = replicate('UPDATE', copiesFor(row.trans_date), row.trans_id, row);
    return { ok: true, trans_id: row.trans_id, row, nodesWritten: res.written, nodesPending: res.pending };
  });
};
exports.remove = async (id) => {
  const existing = await exports.getById(id);
  if (!existing) throw new Error(`Transaction ${id} not found`);
  return withLock(existing.trans_id, async () => {
    await sleep(150);
    const res = replicate('DELETE', copiesFor(existing.trans_date), existing.trans_id, null);
    return { ok: true, trans_id: existing.trans_id, nodesWritten: res.written, nodesPending: res.pending };
  });
};

const REPORTS = {
  'totals-by-year': { title: 'Totals by year', group: (r) => r.trans_date.slice(0, 4), sort: (a, b) => a.label - b.label },
  'totals-by-type': { title: 'Totals by transaction type', group: (r) => r.type, sort: (a, b) => b.count - a.count },
  'top-accounts': { title: 'Top 10 most active accounts', group: (r) => r.account_id, sort: (a, b) => b.count - a.count, limit: 10 }
};
exports.listReports = () => Object.entries(REPORTS).map(([name, r]) => ({ name, title: r.title }));
exports.getReport = async (name) => {
  const rep = REPORTS[name];
  if (!rep) throw new Error('Unknown report: ' + name + '. Use one of: ' + Object.keys(REPORTS).join(', '));
  await sleep(100);
  const { nodes, rows } = visibleRows();
  const g = new Map();
  rows.forEach((r) => {
    const k = String(rep.group(r));
    const a = g.get(k) || { label: k, count: 0, total_credit: 0, total_debit: 0, total_amount: 0 };
    a.count++; a.total_amount += r.amount;
    if (r.type === 'Credit') a.total_credit += r.amount; else a.total_debit += r.amount;
    g.set(k, a);
  });
  let out = [...g.values()].sort(rep.sort);
  if (rep.limit) out = out.slice(0, rep.limit);
  if (name === 'totals-by-year') out.forEach((o) => delete o.total_amount);
  else { out.forEach((o) => { delete o.total_credit; delete o.total_debit; }); }
  return { name, title: rep.title, sourceNodes: nodes, rows: out };
};

exports.setIsolationLevel = async (l) => { if (!ISOLATION_LEVELS.includes(l)) throw new Error('Unknown isolation level'); level = l; return { ok: true, isolationLevel: level }; };
exports.getIsolationLevel = async () => level;
exports.failNode = async (n) => { status[Number(n)] = 'down'; return { ok: true, nodeStatus: { ...status } }; };
exports.recoverNode = async (n) => {
  n = Number(n); status[n] = 'up'; let replayed = 0;
  for (const p of pendingLog.filter((x) => x.target_node === n && x.status === 'PENDING')) {
    if (p.operation === 'DELETE') stores[n].delete(p.trans_id); else stores[n].set(p.trans_id, { ...p.row_data });
    p.status = 'DONE'; p.applied_at = new Date().toISOString(); replayed++;
  }
  return { ok: true, replayed, pendingRemaining: pendingLog.filter((x) => x.target_node === n && x.status === 'PENDING').length, nodeStatus: { ...status } };
};
exports.getNodeStatus = async () => ({ ...status });
exports.getPendingLog = async () => pendingLog.filter((p) => p.status === 'PENDING').map((p) => ({ ...p }));
exports.getCurrentNode = () => 1;

// EXTRA functions Pair B asks Pair A to add (the pages and tests use them only if they exist):
exports.getFromNode = async (n, id) => { // the copy of one row on one specific node
  if (!up(Number(n))) throw new Error(`Node ${n} is down`);
  const r = stores[Number(n)].get(Number(id)); return r ? { ...r } : null;
};
exports.getNodeStats = async (n) => { // control totals of one node
  if (!up(Number(n))) throw new Error(`Node ${n} is down`);
  const v = [...stores[Number(n)].values()];
  return { count: v.length, sumAmount: Math.round(v.reduce((a, r) => a + r.amount, 0) * 100) / 100 };
};

// A read transaction on one node, like Pair A's db.begin(n). Behaviour follows the current isolation level.
exports.beginReader = async (n) => {
  n = Number(n);
  if (!up(n)) throw new Error(`Node ${n} is offline`);
  const lvl = level; const snap = {}; const held = new Set();
  return {
    read: async (id) => {
      id = Number(id); await sleep(30);
      const live = stores[n].get(id); if (!live) return null;
      if (lvl === 'REPEATABLE READ' || lvl === 'SERIALIZABLE') {
        if (!(id in snap)) snap[id] = { ...live };
        if (lvl === 'SERIALIZABLE' && !held.has(id)) { held.add(id); serialReaders.set(id, (serialReaders.get(id) || 0) + 1); }
        return { ...snap[id] };
      }
      return { ...live };
    },
    end: async () => { held.forEach((id) => serialReaders.set(id, serialReaders.get(id) - 1)); held.clear(); }
  };
};
