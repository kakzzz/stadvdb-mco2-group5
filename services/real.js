// services/real.js: the "plug adapter" between Pair B's pages and Pair A's real engine.
//
// Pair B's pages expect every function to answer like the mock:
//   success -> { ok: true,  data: ..., node: <n> }
//   failure -> { ok: false, error: '...', node: <n> }
// Pair A's engine (src/engine) returns the data directly and throws on errors.
// This file calls the engine and rewraps each answer. It does not change how the
// engine works, so the replication, locking and recovery logic stay in src/engine.
//
// Turn it on with USE_MOCK=false in .env.

const engine = require('../src/engine');
const db = require('../src/engine/db');

const isDown = (err) => db.isConnectionError(err);
const fail = (err, node) => ({ ok: false, error: isDown(err) ? `Node ${err.node || node} is down` : err.message, node });

// Pair B's rule for "which node did this come from" when the engine decides by itself.
const fragmentOf = (date) => (Number(String(date).slice(0, 4)) <= 1996 ? 2 : 3);

// Read one row from ONE specific node, inside a transaction at the current isolation level,
// so the concurrency page shows real isolation-level behaviour.
async function readFromNode(n, id) {
  const conn = await db.begin(n);
  try {
    const [rows] = await conn.query('SELECT * FROM trans WHERE trans_id = ?', [Number(id)]);
    await conn.commit();
    return rows[0] || null;
  } catch (err) {
    try { await conn.rollback(); } catch { /* node may be gone */ }
    throw err;
  } finally {
    conn.release();
  }
}

// ---------- Search ----------
// Pages send: trans_id, account_id, type, date_from, date_to, year_from, year_to.
// Engine wants: trans_id, account_id, type, from_date, to_date.
function toEngineFilters(f = {}) {
  const out = { limit: 100 };
  if (f.trans_id) out.trans_id = f.trans_id;
  if (f.account_id) out.account_id = f.account_id;
  if (f.type) out.type = f.type;
  const froms = [f.date_from, f.year_from && `${f.year_from}-01-01`].filter(Boolean).sort();
  const tos = [f.date_to, f.year_to && `${f.year_to}-12-31`].filter(Boolean).sort();
  if (froms.length) out.from_date = froms[froms.length - 1]; // the later start wins
  if (tos.length) out.to_date = tos[0];                       // the earlier end wins
  return out;
}

exports.search = async (filters = {}, opts) => {
  const ef = toEngineFilters(filters);
  // "Inspect one node": read only that node's own copy.
  if (opts && opts.node) {
    const n = Number(opts.node);
    try {
      const where = [], params = [];
      if (ef.trans_id) { where.push('trans_id = ?'); params.push(Number(ef.trans_id)); }
      if (ef.account_id) { where.push('account_id = ?'); params.push(Number(ef.account_id)); }
      if (ef.type) { where.push('type = ?'); params.push(ef.type); }
      if (ef.from_date) { where.push('trans_date >= ?'); params.push(ef.from_date); }
      if (ef.to_date) { where.push('trans_date <= ?'); params.push(ef.to_date); }
      const rows = await db.query(n,
        `SELECT * FROM trans ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY trans_id LIMIT ${ef.limit}`, params);
      return { ok: true, data: rows, node: n };
    } catch (err) { return fail(err, n); }
  }
  try {
    const rows = await engine.search(ef);
    rows.sort((a, b) => a.trans_id - b.trans_id);
    return { ok: true, data: rows, node: db.NODE_ID || 1 };
  } catch (err) { return fail(err, 1); }
};

// ---------- One row ----------
exports.getById = async (id, opts) => {
  if (opts && opts.node) {
    const n = Number(opts.node);
    try {
      const row = await readFromNode(n, id);
      return row ? { ok: true, data: row, node: n }
        : { ok: false, error: n === 1 ? 'Not found' : `Transaction ${id} is not stored on Node ${n}`, node: n };
    } catch (err) { return fail(err, n); }
  }
  try {
    const row = await engine.getById(id);
    return row ? { ok: true, data: row, node: db.NODE_ID || 1 } : { ok: false, error: 'Not found', node: db.NODE_ID || 1 };
  } catch (err) { return fail(err, 1); }
};

// ---------- Insert ----------
// The pages don't ask for a balance (they use 5 columns), but our table has one.
// We fill it in like the bank would: the account's latest balance before this date, plus or minus the amount.
async function computeBalance(row) {
  const signed = row.type === 'Credit' ? Number(row.amount) : -Number(row.amount);
  try {
    const history = await engine.search({ account_id: row.account_id, to_date: row.trans_date, limit: 500 });
    const last = history[history.length - 1];
    return Math.round(((last ? Number(last.balance) : 0) + signed) * 100) / 100;
  } catch {
    return signed;
  }
}

exports.insert = async (row) => {
  try {
    const input = { ...row };
    if (input.balance === undefined || input.balance === '') input.balance = await computeBalance(input);
    const r = await engine.insert(input);
    const saved = await engine.getById(r.trans_id);
    return { ok: true, data: saved || { trans_id: r.trans_id }, node: r.nodesWritten[0], nodesWritten: r.nodesWritten, nodesPending: r.nodesPending };
  } catch (err) { return fail(err, db.NODE_ID || 1); }
};

// ---------- Update ----------
// opts.node is where the page says the write starts. Our engine always writes BOTH copies
// (Node 1 first, then the fragment), so we only check that the starting node is online,
// to match what the failure cases expect.
exports.update = async (id, changes = {}, opts) => {
  const n = opts && opts.node ? Number(opts.node) : (db.NODE_ID || 1);
  if (opts && opts.node && db.simulatedDown[n]) return { ok: false, error: `Node ${n} is down`, node: n };
  try {
    const clean = {};
    for (const k of ['account_id', 'type', 'amount', 'balance', 'trans_date']) {
      if (changes[k] !== undefined && changes[k] !== '') clean[k] = changes[k];
    }
    const r = await engine.update(id, clean);
    return { ok: true, data: r.row, node: n, nodesWritten: r.nodesWritten, nodesPending: r.nodesPending };
  } catch (err) { return fail(err, n); }
};

// ---------- Delete ----------
exports.remove = async (id) => {
  try {
    const r = await engine.remove(id);
    return { ok: true, data: { deleted: Number(id) }, node: r.nodesWritten[0], nodesWritten: r.nodesWritten, nodesPending: r.nodesPending };
  } catch (err) { return fail(err, db.NODE_ID || 1); }
};

// ---------- Reports ----------
// Same SQL as docs/reports.sql. Read from Node 1; if it's down, read Node 2 + Node 3 and combine.
const REPORTS = {
  'net-cash-flow': {
    sql: `SELECT YEAR(trans_date) AS k, COUNT(*) AS txn_count,
                 SUM(CASE WHEN type = 'Credit' THEN amount ELSE 0 END) AS total_credit,
                 SUM(CASE WHEN type <> 'Credit' THEN amount ELSE 0 END) AS total_debit
          FROM trans GROUP BY YEAR(trans_date)`,
    build: (groups) => ({
      columns: ['year', 'txn_count', 'total_credit', 'total_debit', 'net_cash_flow'],
      rows: groups.sort((a, b) => a.k - b.k)
        .map((g) => [String(g.k), g.txn_count, g.total_credit, g.total_debit, g.total_credit - g.total_debit]),
    }),
  },
  'top-accounts': {
    sql: `SELECT account_id AS k, COUNT(*) AS txn_count,
                 SUM(CASE WHEN type = 'Credit' THEN amount ELSE -amount END) AS net_cash_flow
          FROM trans GROUP BY account_id`,
    build: (groups) => ({
      columns: ['rank', 'account_id', 'txn_count', 'net_cash_flow'],
      rows: groups.sort((a, b) => b.net_cash_flow - a.net_cash_flow).slice(0, 10)
        .map((g, i) => [i + 1, g.k, g.txn_count, g.net_cash_flow]),
    }),
  },
  'transaction-mix': {
    sql: `SELECT CASE WHEN type = 'Credit' THEN 'Credit' ELSE 'Debit' END AS k,
                 COUNT(*) AS txn_count, SUM(amount) AS total_amount
          FROM trans GROUP BY CASE WHEN type = 'Credit' THEN 'Credit' ELSE 'Debit' END`,
    build: (groups) => ({
      columns: ['type', 'txn_count', 'total_amount', 'avg_amount'],
      rows: groups.map((g) => [g.k, g.txn_count, g.total_amount, Math.round((g.total_amount / g.txn_count) * 100) / 100]),
    }),
  },
};

exports.getReport = async (name) => {
  const report = REPORTS[name];
  if (!report) return { ok: false, error: 'Unknown report', node: 1 };
  let parts, source;
  try {
    parts = [await db.query(1, report.sql)];
    source = 1;
  } catch (err) {
    if (!isDown(err)) return fail(err, 1);
    try {
      parts = [await db.query(2, report.sql), await db.query(3, report.sql)];
      source = '2 + 3';
    } catch (err2) { return fail(err2, 2); }
  }
  // Add up the groups from each part (an account can have rows on both Node 2 and Node 3).
  const merged = new Map();
  for (const row of parts.flat()) {
    const acc = merged.get(String(row.k)) || { k: row.k };
    for (const [col, v] of Object.entries(row)) if (col !== 'k') acc[col] = (acc[col] || 0) + Number(v);
    merged.set(String(row.k), acc);
  }
  const round = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);
  const data = report.build([...merged.values()]);
  data.rows = data.rows.map((r) => r.map(round));
  return { ok: true, data, node: source };
};

// ---------- Isolation level ----------
exports.setIsolationLevel = async (level) => {
  try { db.setIsolationLevel(level); return { ok: true, data: { level }, node: db.NODE_ID || 1 }; }
  catch (err) { return fail(err, db.NODE_ID || 1); }
};
exports.getIsolationLevel = () => db.getIsolationLevel(); // the pages call this without await

// ---------- Failure and recovery ----------
exports.failNode = async (n) => {
  try { await engine.failNode(Number(n)); return { ok: true, data: { node: Number(n), status: 'down' } }; }
  catch (err) { return fail(err, Number(n)); }
};

exports.recoverNode = async (n) => {
  try {
    const r = await engine.recoverNode(Number(n));
    return { ok: true, data: { node: Number(n), status: r.nodeStatus[n], replayed: r.replayed, pendingRemaining: r.pendingRemaining } };
  } catch (err) { return fail(err, Number(n)); }
};

exports.getNodeStatus = async () => {
  try { return { ok: true, data: await engine.getNodeStatus() }; }
  catch (err) { return fail(err, 1); }
};

// The pages want: { target, origin, op, id, changes, at }
exports.getPendingLog = async () => {
  try {
    const log = await engine.getPendingLog();
    return {
      ok: true,
      data: log.map((p) => ({
        target: p.target_node,
        origin: p.stored_on,
        op: String(p.operation).toLowerCase(),
        id: p.trans_id,
        changes: typeof p.row_data === 'string' ? JSON.parse(p.row_data) : p.row_data,
        at: p.created_at,
      })),
    };
  } catch (err) { return fail(err, 1); }
};

// Control totals for one node (Node 2 + Node 3 should equal Node 1).
exports.getNodeStats = async (n) => {
  n = Number(n);
  try {
    const [s] = await db.query(n,
      `SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS sumAmount,
              COALESCE(SUM(CASE WHEN type = 'Credit' THEN amount ELSE -amount END), 0) AS sumSigned
       FROM trans`);
    const round = (x) => Math.round(Number(x) * 100) / 100;
    return { ok: true, node: n, data: { count: Number(s.count), sumAmount: round(s.sumAmount), sumSigned: round(s.sumSigned) } };
  } catch (err) { return fail(err, n); }
};

exports.fragmentOf = fragmentOf;
