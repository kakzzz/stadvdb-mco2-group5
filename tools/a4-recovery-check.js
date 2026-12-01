
require('dotenv').config();

const engine = require('../src/engine');
const db = require('../src/engine/db');

async function verifyBalance(node, id, expected) {
  const rows = await db.query(
    node,
    'SELECT balance FROM trans WHERE trans_id = ?',
    [id]
  );

  if (!rows.length || Number(rows[0].balance) !== expected) {
    throw new Error(
      `Node ${node}: expected balance ${expected}, got ${
        rows.length ? rows[0].balance : 'NO ROW'
      }`
    );
  }

  console.log(`Node ${node} balance verified: ${expected}`);
}

async function run() {
  let testId = null;

  try {
    console.log('========== A4 FAILURE AND RECOVERY ==========');

    // Create a row replicated to Node 1 and Node 2.
    const inserted = await engine.insert({
      account_id: 999994,
      trans_date: '1995-07-01',
      type: 'Credit',
      amount: 1,
      balance: 100,
    });

    testId = inserted.trans_id;

    console.log('Test record:', testId);
    console.log('Initial copies:', inserted.nodesWritten);

    // ==========================================
    // TEST 1: NODE 2 FAILURE, THEN RECOVERY
    // ==========================================

    console.log('\n--- TEST 1: NODE 2 FAILURE ---');

    await engine.failNode(2);
    console.log('Node 2 marked offline.');

    const update1 = await engine.update(testId, {
      balance: 200,
    });

    console.log('Write completed with Node 2 offline.');
    console.log('Copies written:', update1.nodesWritten);
    console.log('Copies pending:', update1.nodesPending);

    if (!update1.nodesPending.includes(2)) {
      throw new Error('Expected Node 2 to have a pending replication entry.');
    }

    await verifyBalance(1, testId, 200);

    const pending1 = await db.query(
      1,
      `SELECT * FROM replication_log
       WHERE target_node = 2 AND status = 'PENDING'
       AND trans_id = ?`,
      [testId]
    );

    if (!pending1.length) {
      throw new Error('Missing pending replication log on Node 1.');
    }

    console.log('Pending log found on Node 1.');

    console.log('\nRecovering Node 2...');
    const recovery2 = await engine.recoverNode(2);

    console.log('Recovery result:', recovery2);

    await verifyBalance(1, testId, 200);
    await verifyBalance(2, testId, 200);

    const done1 = await db.query(
      1,
      `SELECT status, applied_at FROM replication_log
       WHERE target_node = 2 AND trans_id = ?
       ORDER BY log_id DESC LIMIT 1`,
      [testId]
    );

    if (!done1.length || done1[0].status !== 'DONE') {
      throw new Error('Node 2 replication log was not marked DONE.');
    }

    console.log('Node 2 recovery: PASS');

    // ==========================================
    // TEST 2: NODE 1 FAILURE, THEN RECOVERY
    // ==========================================

    console.log('\n--- TEST 2: NODE 1 FAILURE ---');

    await engine.failNode(1);
    console.log('Node 1 marked offline.');

    const update2 = await engine.update(testId, {
      balance: 300,
    });

    console.log('Write completed with Node 1 offline.');
    console.log('Copies written:', update2.nodesWritten);
    console.log('Copies pending:', update2.nodesPending);

    if (!update2.nodesPending.includes(1)) {
      throw new Error('Expected Node 1 to have a pending replication entry.');
    }

    await verifyBalance(2, testId, 300);

    const pending2 = await db.query(
      2,
      `SELECT * FROM replication_log
       WHERE target_node = 1 AND status = 'PENDING'
       AND trans_id = ?`,
      [testId]
    );

    if (!pending2.length) {
      throw new Error('Missing pending replication log on Node 2.');
    }

    console.log('Pending log found on Node 2.');

    console.log('\nRecovering Node 1...');
    const recovery1 = await engine.recoverNode(1);

    console.log('Recovery result:', recovery1);

    await verifyBalance(1, testId, 300);
    await verifyBalance(2, testId, 300);

    const done2 = await db.query(
      2,
      `SELECT status, applied_at FROM replication_log
       WHERE target_node = 1 AND trans_id = ?
       ORDER BY log_id DESC LIMIT 1`,
      [testId]
    );

    if (!done2.length || done2[0].status !== 'DONE') {
      throw new Error('Node 1 replication log was not marked DONE.');
    }

    console.log('Node 1 recovery: PASS');

    console.log('\n========== A4 SUMMARY ==========');
    console.log('Node 2 failure and recovery: PASS');
    console.log('Node 1 failure and recovery: PASS');
    console.log('Replication consistency: PASS');

  } finally {
    // Restore availability before cleanup.
    for (const n of [1, 2]) {
      try {
        await engine.recoverNode(n);
      } catch (err) {
        console.error(`Could not recover Node ${n}:`, err.message);
      }
    }

    if (testId !== null) {
      try {
        await engine.remove(testId);
        console.log('Test record removed:', testId);
      } catch (err) {
        console.error('Cleanup failed:', err.message);
        console.error('Manual cleanup ID:', testId);
      }
    }

    console.log('Final node status:', await engine.getNodeStatus());
  }
}

run().catch(err => {
  console.error('\nA4 TEST FAILED:', err.message);
  process.exitCode = 1;
});
