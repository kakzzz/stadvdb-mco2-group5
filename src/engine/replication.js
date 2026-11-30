// replication.js: our own update and replication strategy (no built-in MySQL replication).
//
// Every row has 2 copies: Node 1 and its fragment (Node 2 or 3).
// Every write (insert, update, delete) runs this algorithm:
//
//   1. Find the row's 2 copies. Order: Node 1 first, then the fragment.
//   2. Start a transaction on each copy that is online.
//   3. Lock the row on each copy, in that same order (SELECT ... FOR UPDATE).
//   4. Apply the change to each online copy.
//   5. For each offline copy, write a PENDING note in replication_log,
//      on the first online copy, inside the same transaction.
//   6. Commit, in the same order.
//
// The fixed order prevents deadlocks. The note being in the same transaction
// means a change can never be saved without its note (all or nothing).

const crypto = require('crypto');
const db = require('./db');

const COLUMNS = ['trans_id', 'account_id', 'trans_date', 'type', 'amount', 'balance'];

// Apply a change to one copy. Written so that running it twice is safe
// (needed when recovery replays a PENDING note).
async function applyChange(conn, op, transId, row) {
  if (op === 'DELETE') {
    await conn.query('DELETE FROM trans WHERE trans_id = ?', [transId]);
    return;
  }
  // INSERT and UPDATE both become "make this row look exactly like this".
  const values = COLUMNS.map(c => row[c]);
  await conn.query(
    `INSERT INTO trans (${COLUMNS.join(', ')}) VALUES (?, ?, ?, ?, ?, ?) AS new
     ON DUPLICATE KEY UPDATE
       account_id = new.account_id, trans_date = new.trans_date, type = new.type,
       amount = new.amount, balance = new.balance`,
    values
  );
}

async function writePendingNote(conn, txnId, targetNode, op, transId, row) {
  await conn.query(
    `INSERT INTO replication_log (txn_id, target_node, operation, trans_id, row_data)
     VALUES (?, ?, ?, ?, ?)`,
    [txnId, targetNode, op, transId, row ? JSON.stringify(row) : null]
  );
}

async function safeRollback(conn) {
  try { await conn.rollback(); } catch { /* node may be gone */ }
  try { conn.release(); } catch { /* ignore */ }
}

// The main algorithm.
//   op:      'INSERT' | 'UPDATE' | 'DELETE'
//   copies:  e.g. [1, 3] (Node 1 first)
//   transId: the row's id
//   buildRow(currentRow): returns the new row (INSERT/UPDATE) or null (DELETE).
//            currentRow is the locked row from the first online copy (null for INSERT).
//
// Returns { txnId, row, written: [...], pending: [...] }
async function replicatedWrite({ op, copies, transId, buildRow }) {
  const txnId = crypto.randomUUID();
  const conns = {};
  let online = [];
  const offline = [];

  // Step 2: start a transaction on each online copy (Node 1 first).
  for (const n of copies) {
    try {
      conns[n] = await db.begin(n);
      online.push(n);
    } catch (err) {
      if (!db.isConnectionError(err)) {
        for (const m of online) await safeRollback(conns[m]);
        throw err;
      }
      offline.push(n);
    }
  }
  if (online.length === 0) {
    throw new Error(`Cannot ${op.toLowerCase()} transaction ${transId}: all copies (Nodes ${copies.join(', ')}) are offline`);
  }

  // Lost a node in the middle of the transaction: undo it there and treat it as offline.
  async function dropNode(n) {
    await safeRollback(conns[n]);
    online = online.filter(m => m !== n);
    offline.push(n);
    if (online.length === 0) throw new Error(`All copies went offline during ${op.toLowerCase()} of ${transId}`);
  }

  let row = null;
  try {
    // Step 3: lock the row on each copy, in order.
    let current = null;
    if (op !== 'INSERT') {
      for (const n of [...online]) {
        try {
          const [rows] = await conns[n].query('SELECT * FROM trans WHERE trans_id = ? FOR UPDATE', [transId]);
          if (current === null && rows.length > 0) current = rows[0];
        } catch (err) {
          if (!db.isConnectionError(err)) throw err;
          await dropNode(n);
        }
      }
      if (current === null) throw new Error(`Transaction ${transId} not found`);
    }

    row = buildRow(current);

    // Step 4: apply the change on each online copy.
    for (const n of [...online]) {
      try {
        await applyChange(conns[n], op, transId, row);
      } catch (err) {
        if (!db.isConnectionError(err)) throw err;
        await dropNode(n);
      }
    }

    // Step 5: PENDING notes for offline copies, on the first online copy.
    for (const target of offline) {
      await writePendingNote(conns[online[0]], txnId, target, op, transId, row);
    }
  } catch (err) {
    for (const n of online) await safeRollback(conns[n]);
    throw err;
  }

  // Step 6: commit, in order.
  const committed = [];
  const lateFailures = [];
  for (const n of online) {
    try {
      await conns[n].commit();
      committed.push(n);
    } catch (err) {
      if (committed.length === 0) {
        // Nothing saved anywhere yet: undo everything.
        for (const m of online) await safeRollback(conns[m]);
        throw err;
      }
      lateFailures.push(n); // saved on an earlier copy, but this one failed
    } finally {
      try { conns[n].release(); } catch { /* ignore */ }
    }
  }

  // A copy failed at the very last moment: leave a note for it on a copy that has the change.
  for (const target of lateFailures) {
    const conn = await db.getConnection(committed[0]);
    try {
      await writePendingNote(conn, txnId, target, op, transId, row);
    } finally {
      conn.release();
    }
  }

  return {
    txnId,
    row,
    written: committed,
    pending: [...offline, ...lateFailures],
  };
}

module.exports = { COLUMNS, applyChange, writePendingNote, replicatedWrite };
