// Engine: the ONLY place that talks to the 3 databases.
// Pair B: call these functions from routes. Do not write SQL against the nodes yourself.
// Pair A: every function below returns FAKE data for now. Replace them with real logic in Phase 4.

const FAKE_ROWS = [
  { trans_id: 1, account_id: 2378, trans_date: '1993-01-01', type: 'Credit', amount: 700, balance: 700 },
  { trans_id: 2, account_id: 576, trans_date: '1995-06-12', type: 'Debit (Withdrawal)', amount: 900, balance: 900 },
  { trans_id: 3, account_id: 704, trans_date: '1997-03-04', type: 'Credit', amount: 1000, balance: 1000 },
  { trans_id: 4, account_id: 3818, trans_date: '1998-11-30', type: 'Debit (Withdrawal)', amount: 600, balance: 600 },
];

const ISOLATION_LEVELS = ['READ UNCOMMITTED', 'READ COMMITTED', 'REPEATABLE READ', 'SERIALIZABLE'];

let isolationLevel = 'REPEATABLE READ';
const nodeStatus = { 1: 'up', 2: 'up', 3: 'up' };

// ---------- Basic data access ----------

// filters: { account_id?, type?, from_date?, to_date?, limit? }
async function search(filters = {}) {
  let rows = FAKE_ROWS;
  if (filters.account_id) rows = rows.filter(r => r.account_id === Number(filters.account_id));
  if (filters.type) rows = rows.filter(r => r.type === filters.type);
  return rows.slice(0, filters.limit || 50);
}

async function getById(id) {
  return FAKE_ROWS.find(r => r.trans_id === Number(id)) || null;
}

// row: { account_id, trans_date, type, amount, balance }
// returns: { ok, trans_id, nodesWritten: [...] }
async function insert(row) {
  return { ok: true, trans_id: 99999, nodesWritten: [1, row.trans_date < '1997-01-01' ? 2 : 3] };
}

// changes: any of { type, amount, balance }
async function update(id, changes) {
  return { ok: true, trans_id: Number(id), nodesWritten: [1, 2] };
}

async function remove(id) {
  return { ok: true, trans_id: Number(id), nodesWritten: [1, 2] };
}

// name: e.g. 'totals-by-year', 'totals-by-type', 'top-accounts'
async function getReport(name) {
  return { name, rows: [{ label: 'example', value: 123 }] };
}

// ---------- Concurrency ----------

async function setIsolationLevel(level) {
  if (!ISOLATION_LEVELS.includes(level)) throw new Error('Unknown isolation level: ' + level);
  isolationLevel = level;
  return { ok: true, isolationLevel };
}

async function getIsolationLevel() {
  return isolationLevel;
}

// ---------- Failure and recovery ----------

async function failNode(n) {
  nodeStatus[n] = 'down';
  return { ok: true, nodeStatus };
}

async function recoverNode(n) {
  nodeStatus[n] = 'up';
  return { ok: true, replayed: 0, nodeStatus };
}

async function getNodeStatus() {
  return { ...nodeStatus };
}

async function getPendingLog() {
  return [];
}

module.exports = {
  ISOLATION_LEVELS,
  search, getById, insert, update, remove, getReport,
  setIsolationLevel, getIsolationLevel,
  failNode, recoverNode, getNodeStatus, getPendingLog,
};
