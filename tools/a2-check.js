// A2 check: tests sharding and replication on the REAL 3 nodes.
// Run from the repo folder:  npm run check:a2
//
// It inserts one test row, updates it, simulates Node 2 being down,
// then deletes the row and cleans up. Prints what each node holds at each step.

require('dotenv').config();
const db = require('../src/engine/db');
const engine = require('../src/engine');

async function show(label, id) {
  const out = [];
  for (const n of [1, 2, 3]) {
    try {
      const rows = await db.query(n, 'SELECT amount, balance FROM trans WHERE trans_id = ?', [id]);
      out.push(`Node ${n}: ${rows.length ? `amount=${rows[0].amount}, balance=${rows[0].balance}` : '(no row)'}`);
    } catch {
      out.push(`Node ${n}: offline`);
    }
  }
  console.log(`\n${label}\n  ` + out.join('\n  '));
}

(async () => {
  console.log('Node status:', await engine.getNodeStatus());

  // 1. Insert a 1996 row -> should go to Node 1 + Node 2 only
  const ins = await engine.insert({ account_id: 1, trans_date: '1996-06-15', type: 'Credit', amount: 100, balance: 100 });
  const id = ins.trans_id;
  console.log(`\nInserted test row ${id}. Written to Nodes ${ins.nodesWritten.join(', ')}`);
  await show('After insert (expect: Node 1 and 2 have it, Node 3 does not)', id);

  // 2. Update -> both copies change
  await engine.update(id, { amount: 200 });
  await show('After update to 200 (expect: Node 1 and 2 both show 200)', id);

  // 3. Node 2 "down" -> change saved on Node 1 with a PENDING note for Node 2
  await engine.failNode(2);
  const upd = await engine.update(id, { amount: 300 });
  console.log(`\nWith Node 2 down: written to Nodes ${upd.nodesWritten.join(', ')}, pending for Nodes ${upd.nodesPending.join(', ')}`);
  await engine.recoverNode(2);
  await show('After update to 300 while Node 2 was down (expect: Node 1 = 300, Node 2 still 200)', id);
  const notes = (await engine.getPendingLog()).filter(r => r.trans_id === id);
  console.log(`\nPENDING notes for this row: ${notes.length} (expect 1, stored on Node 1, target Node 2)`);
  for (const n of notes) console.log(`  stored on Node ${n.stored_on} -> target Node ${n.target_node}, ${n.operation}, amount=${n.row_data && n.row_data.amount}`);

  // 4. Clean up: delete the row and its test notes
  await engine.remove(id);
  await show('After delete (expect: no row anywhere)', id);
  for (const n of [1, 2, 3]) {
    try { await db.query(n, 'DELETE FROM replication_log WHERE trans_id = ?', [id]); } catch { /* offline */ }
  }
  console.log('\nCleaned up test notes. Done.');
  process.exit(0);
})().catch(err => {
  console.error('\nCHECK FAILED:', err.message);
  process.exit(1);
});
