// Engine: the ONLY place that talks to the 3 databases.
// Pair B: call these functions from routes. Do not write SQL against the nodes yourself.
//
// Done (A2): search, getById, insert, update, remove, getReport, isolation level, node status.
// Still simple (A4 will finish): failNode / recoverNode just flip a switch; no replay yet.

const db = require('./db');
const router = require('./router');
const { replicatedWrite, applyChange } = require('./replication');

const TYPES = ['Credit', 'Debit (Withdrawal)', 'VYBER'];
const UPDATABLE = ['account_id', 'type', 'amount', 'balance']; // trans_date cannot change (it decides the fragment)

// ---------- Helpers ----------

// Run fn on the first node in the list that is online.
async function onFirstOnline(nodes, fn) {
  const errors = [];
  for (const n of nodes) {
    try {
      return { node: n, result: await fn(n) };
    } catch (err) {
      if (!db.isConnectionError(err)) throw err;
      errors.push(n);
    }
  }
  throw new Error(`No node available (tried Nodes ${errors.join(', ')})`);
}

// Pick where to read from for a date range:
//   - one fragment, and this app runs on it -> read locally
//   - otherwise Node 1 (has everything)
//   - Node 1 offline -> combine the fragments
function readPlan(fromDate, toDate) {
  const fragments = router.fragmentsForRange(fromDate, toDate);
  if (fragments.length === 1 && fragments[0] === db.NODE_ID) {
    return [[db.NODE_ID], [1]]; // local first, then Node 1
  }
  return [[1], fragments.length === 1 ? [fragments[0]] : fragments];
}

// Try plan A (one node). If it fails, use plan B (one or more nodes, combined).
async function readWithFallback(fromDate, toDate, runOnNode) {
  const [planA, planB] = readPlan(fromDate, toDate);
  try {
    return { nodes: planA, parts: [await runOnNode(planA[0])] };
  } catch (err) {
    if (!db.isConnectionError(err)) throw err;
  }
  const parts = [];
  for (const n of planB) {
    try {
      parts.push(await runOnNode(n));
    } catch (err) {
      if (!db.isConnectionError(err)) throw err;
      throw new Error(`Data not available: Node ${planA[0]} and Node ${n} are both offline`);
    }
  }
  return { nodes: planB, parts };
}

function validateRow(row) {
  if (!row.trans_date || !/^\d{4}-\d{2}-\d{2}$/.test(row.trans_date)) throw new Error('trans_date must be YYYY-MM-DD');
  if (!TYPES.includes(row.type)) throw new Error('type must be one of: ' + TYPES.join(', '));
  for (const k of ['account_id', 'amount', 'balance']) {
    if (row[k] === undefined || row[k] === '' || isNaN(Number(row[k]))) throw new Error(`${k} must be a number`);
  }
}

// ---------- New IDs ----------
// Each app gets its own ID range, so two nodes never pick the same ID:
//   Node 1: 10,000,001+   Node 2: 20,000,001+   Node 3: 30,000,001+   laptop: 90,000,001+

const ID_BASE = (db.NODE_ID || 9) * 10_000_000;
let nextId = null;
let nextIdLoading = null;

async function loadNextId() {
  const sql = 'SELECT COALESCE(MAX(trans_id), ?) AS max_id FROM trans WHERE trans_id > ? AND trans_id < ?';
  const params = [ID_BASE, ID_BASE, ID_BASE + 10_000_000];
  let max = ID_BASE;
  try {
    max = (await db.query(1, sql, params))[0].max_id;
  } catch (err) {
    if (!db.isConnectionError(err)) throw err;
    for (const n of [2, 3]) {
      try { max = Math.max(max, (await db.query(n, sql, params))[0].max_id); }
      catch (e) { if (!db.isConnectionError(e)) throw e; }
    }
  }
  return Number(max);
}

async function newId() {
  if (nextId === null) {
    if (!nextIdLoading) nextIdLoading = loadNextId();
    const max = await nextIdLoading;
    if (nextId === null) nextId = max;
  }
  nextId += 1; // JavaScript runs one step at a time, so two inserts never get the same number
  return nextId;
}

// ---------- Basic data access ----------

// filters: { trans_id?, account_id?, type?, from_date?, to_date?, limit? }
async function search(filters = {}) {
  const where = [];
  const params = [];
  if (filters.trans_id) { where.push('trans_id = ?'); params.push(Number(filters.trans_id)); }
  if (filters.account_id) { where.push('account_id = ?'); params.push(Number(filters.account_id)); }
  if (filters.type) { where.push('type = ?'); params.push(filters.type); }
  if (filters.from_date) { where.push('trans_date >= ?'); params.push(filters.from_date); }
  if (filters.to_date) { where.push('trans_date <= ?'); params.push(filters.to_date); }
  const limit = Math.min(Number(filters.limit) || 50, 500);

  const sql = `SELECT * FROM trans ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
               ORDER BY trans_date, trans_id LIMIT ${limit}`;

  const { parts } = await readWithFallback(filters.from_date, filters.to_date, n => db.query(n, sql, params));
  return parts.flat()
    .sort((a, b) => a.trans_date.localeCompare(b.trans_date) || a.trans_id - b.trans_id)
    .slice(0, limit);
}

async function getById(id) {
  id = Number(id);
  // We don't know the date yet, so: this node first (if it's a fragment), then Node 1, then the fragments.
  const order = [...new Set([db.NODE_ID, 1, 2, 3].filter(n => n >= 1))];
  for (const n of order) {
    try {
      const rows = await db.query(n, 'SELECT * FROM trans WHERE trans_id = ?', [id]);
      if (rows.length > 0) return rows[0];
      if (n === 1) return null; // Node 1 has everything, so it doesn't exist
    } catch (err) {
      if (!db.isConnectionError(err)) throw err;
    }
  }
  return null;
}

// row: { account_id, trans_date, type, amount, balance }
async function insert(row) {
  validateRow(row);
  const transId = await newId();
  const newRow = {
    trans_id: transId,
    account_id: Number(row.account_id),
    trans_date: row.trans_date,
    type: row.type,
    amount: Number(row.amount),
    balance: Number(row.balance),
  };
  const result = await replicatedWrite({
    op: 'INSERT',
    copies: router.copiesFor(newRow.trans_date),
    transId,
    buildRow: () => newRow,
  });
  return { ok: true, trans_id: transId, nodesWritten: result.written, nodesPending: result.pending };
}

// changes: any of { account_id, type, amount, balance }
async function update(id, changes) {
  const existing = await getById(id);
  if (!existing) throw new Error(`Transaction ${id} not found`);
  if (changes.trans_date && changes.trans_date !== existing.trans_date) {
    throw new Error('trans_date cannot be changed (it decides which node stores the row)');
  }
  const result = await replicatedWrite({
    op: 'UPDATE',
    copies: router.copiesFor(existing.trans_date),
    transId: existing.trans_id,
    buildRow: current => {
      const updated = { ...current };
      for (const k of UPDATABLE) {
        if (changes[k] !== undefined && changes[k] !== '') updated[k] = k === 'type' ? changes[k] : Number(changes[k]);
      }
      validateRow(updated);
      return updated;
    },
  });
  return { ok: true, trans_id: existing.trans_id, row: result.row, nodesWritten: result.written, nodesPending: result.pending };
}

async function remove(id) {
  const existing = await getById(id);
  if (!existing) throw new Error(`Transaction ${id} not found`);
  const result = await replicatedWrite({
    op: 'DELETE',
    copies: router.copiesFor(existing.trans_date),
    transId: existing.trans_id,
    buildRow: () => null,
  });
  return { ok: true, trans_id: existing.trans_id, nodesWritten: result.written, nodesPending: result.pending };
}

// ---------- Reports ----------
// Each report is grouped on each source node, then combined here (sums add up across fragments).

const REPORTS = {
  'totals-by-year': {
    title: 'Totals by year',
    sql: `SELECT YEAR(trans_date) AS label, COUNT(*) AS count,
                 SUM(CASE WHEN type = 'Credit' THEN amount ELSE 0 END) AS total_credit,
                 SUM(CASE WHEN type <> 'Credit' THEN amount ELSE 0 END) AS total_debit
          FROM trans GROUP BY YEAR(trans_date)`,
    sort: (a, b) => a.label - b.label,
  },
  'totals-by-type': {
    title: 'Totals by transaction type',
    sql: `SELECT type AS label, COUNT(*) AS count, SUM(amount) AS total_amount
          FROM trans GROUP BY type`,
    sort: (a, b) => b.count - a.count,
  },
  'top-accounts': {
    title: 'Top 10 most active accounts',
    sql: `SELECT account_id AS label, COUNT(*) AS count, SUM(amount) AS total_amount
          FROM trans GROUP BY account_id`,
    sort: (a, b) => b.count - a.count,
    limit: 10,
  },
};

async function getReport(name) {
  const report = REPORTS[name];
  if (!report) throw new Error('Unknown report: ' + name + '. Use one of: ' + Object.keys(REPORTS).join(', '));

  const { nodes, parts } = await readWithFallback(null, null, n => db.query(n, report.sql));

  const combined = new Map();
  for (const row of parts.flat()) {
    const key = String(row.label);
    const acc = combined.get(key) || { label: row.label };
    for (const [k, v] of Object.entries(row)) {
      if (k !== 'label') acc[k] = (acc[k] || 0) + Number(v);
    }
    combined.set(key, acc);
  }
  let rows = [...combined.values()].sort(report.sort);
  if (report.limit) rows = rows.slice(0, report.limit);
  for (const r of rows) for (const k of Object.keys(r)) if (typeof r[k] === 'number') r[k] = Math.round(r[k] * 100) / 100;

  return { name, title: report.title, sourceNodes: nodes, rows };
}

function listReports() {
  return Object.entries(REPORTS).map(([name, r]) => ({ name, title: r.title }));
}

// ---------- Concurrency ----------

async function setIsolationLevel(level) {
  db.setIsolationLevel(level);
  return { ok: true, isolationLevel: db.getIsolationLevel() };
}

async function getIsolationLevel() {
  return db.getIsolationLevel();
}

// ---------- Failure and recovery (A4 will finish these) ----------

async function failNode(n) {
  db.simulatedDown[n] = true;
  return { ok: true, nodeStatus: await getNodeStatus() };
}

// ---------- Recovery ----------
// When a node comes back, it must catch up on the changes it missed (the PENDING notes),
// which are stored on the nodes that stayed online.
//
//   1. Keep the node marked DOWN for users while we catch up, so nobody reads old data from it.
//   2. For each PENDING note for this node (oldest first):
//        - lock the row on both copies, always Node 1 first (same order as normal writes, no deadlocks)
//        - copy the row's CURRENT value from the healthy copy to the recovering node
//          (not the old value saved in the note, so a newer change can never be overwritten)
//        - mark the note DONE in the same transaction that holds the lock on the healthy copy
//   3. Repeat until no notes are left (new ones can appear while we work), then mark the node UP.
//   4. One last pass catches any note written in the moment between steps 2 and 3.

async function replayNote(target, source, note) {
  const id = Number(note.trans_id);
  const order = [Math.min(target, source), Math.max(target, source)]; // Node 1 first
  const conns = {};
  try {
    for (const n of order) conns[n] = await db.begin(n, { force: true });
    let current = null;
    for (const n of order) {
      const [rows] = await conns[n].query('SELECT * FROM trans WHERE trans_id = ? FOR UPDATE', [id]);
      if (n === source) current = rows[0] || null;
    }
    // Copy the healthy copy's current state. If it no longer has the row, it was deleted.
    await applyChange(conns[target], current ? 'UPDATE' : 'DELETE', id, current);
    await conns[source].query(
      "UPDATE replication_log SET status = 'DONE', applied_at = CURRENT_TIMESTAMP(3) WHERE log_id = ? AND status = 'PENDING'",
      [note.log_id]
    );
    await conns[target].commit(); // the recovering node gets the row first
    await conns[source].commit(); // then the note is marked DONE (if this fails, replaying again is safe)
  } catch (err) {
    for (const c of Object.values(conns)) { try { await c.rollback(); } catch { /* node may be gone */ } }
    throw err;
  } finally {
    for (const c of Object.values(conns)) { try { c.release(); } catch { /* ignore */ } }
  }
}

// One pass over every source node. Returns how many notes were replayed.
async function replayPass(n) {
  let replayed = 0;
  for (const source of db.NODES) {
    if (source === n) continue;
    let pending;
    try {
      pending = await db.query(source,
        `SELECT * FROM replication_log WHERE target_node = ? AND status = 'PENDING' ORDER BY log_id`, [n]);
    } catch (err) {
      if (db.isConnectionError(err)) continue; // that source is offline; its notes wait for later
      throw err;
    }
    for (const note of pending) {
      await replayNote(n, source, note);
      replayed++;
    }
  }
  return replayed;
}

async function countPending(n) {
  let count = 0;
  for (const source of db.NODES) {
    if (source === n) continue;
    try {
      const rows = await db.query(source,
        "SELECT COUNT(*) AS count FROM replication_log WHERE target_node = ? AND status = 'PENDING'", [n]);
      count += Number(rows[0].count);
    } catch (err) {
      if (!db.isConnectionError(err)) throw err;
    }
  }
  return count;
}

async function recoverNode(n) {
  n = Number(n);
  if (!db.NODES.includes(n)) throw new Error(`Invalid node: ${n}`);

  // Step 1: stay DOWN for users while catching up.
  db.simulatedDown[n] = true;

  let replayed = 0;
  try {
    // Step 2 and 3: repeat until a pass finds nothing (max 10 passes).
    for (let pass = 0; pass < 10; pass++) {
      const done = await replayPass(n);
      replayed += done;
      if (done === 0) break;
    }
    // Step 3: caught up, so users can use it again.
    db.simulatedDown[n] = false;
    // Step 4: last pass for anything written just before we flipped the switch.
    replayed += await replayPass(n);
  } catch (err) {
    // Recovery failed: keep the node DOWN so nobody reads half-recovered data. It can be retried.
    db.simulatedDown[n] = true;
    throw err;
  }

  return {
    ok: true,
    replayed,
    pendingRemaining: await countPending(n),
    nodeStatus: await getNodeStatus(),
  };
}

async function getNodeStatus() {
  const status = {};
  for (const n of db.NODES) status[n] = (await db.isUp(n)) ? 'up' : 'down';
  return status;
}

// All PENDING notes, from every node that is online.
async function getPendingLog() {
  const all = [];
  for (const n of db.NODES) {
    try {
      const rows = await db.query(n,
        "SELECT * FROM replication_log WHERE status = 'PENDING' ORDER BY log_id");
      for (const r of rows) all.push({ ...r, stored_on: n });
    } catch (err) {
      if (!db.isConnectionError(err)) throw err;
    }
  }
  return all;
}

function getCurrentNode() {
  return db.NODE_ID;
}

module.exports = {
  ISOLATION_LEVELS: db.ISOLATION_LEVELS,
  TYPES,
  search, getById, insert, update, remove, getReport, listReports,
  setIsolationLevel, getIsolationLevel,
  failNode, recoverNode, getNodeStatus, getPendingLog, getCurrentNode,
};
