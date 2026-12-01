
require('dotenv').config();

const engine = require('../src/engine');
const db = require('../src/engine/db');

const assert = (condition, message) => {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
};

async function getBalance(node, id) {
  const rows = await db.query(
    node,
    'SELECT balance FROM trans WHERE trans_id = ?',
    [id]
  );
  return rows.length ? Number(rows[0].balance) : null;
}

async function main() {
  let testId = null;
  let baselineLogId = 0;

  try {
    console.log('\n========== A4 MULTIPLE PENDING WRITES ==========\n');

    // Verify that the database nodes are reachable.
    const initialStatus = await engine.getNodeStatus();
    console.log('Initial node status:', initialStatus);

    assert(
      initialStatus[1] === 'up' &&
      initialStatus[2] === 'up',
      'Required nodes are online before testing'
    );

    // Create a transaction with copies on Node 1 and Node 2.
    const inserted = await engine.insert({
      account_id: 90000001,
      trans_date: '1995-06-15',
      type: 'Credit',
      amount: 100,
      balance: 100,
    });

    testId = inserted.trans_id;

    console.log('Test transaction:', testId);
    console.log('Initial copies:', inserted.nodesWritten);

    assert(
      inserted.nodesWritten.includes(1) &&
      inserted.nodesWritten.includes(2),
      'Initial transaction replicated to Nodes 1 and 2'
    );

    // Save the log ID checkpoint so previous test runs
    // do not affect the assertions in this run.
    const baseline = await db.query(
      1,
      `SELECT COALESCE(MAX(log_id), 0) AS last_log_id
       FROM replication_log`
    );

    baselineLogId = Number(baseline[0].last_log_id);
    console.log('Replication log checkpoint:', baselineLogId);

    // Simulate Node 2 failure.
    console.log('\n--- STEP 1: TAKE NODE 2 OFFLINE ---');

    await engine.failNode(2);
    console.log('Node 2 marked offline.');

    // Perform three updates while Node 2 is offline.
    console.log('\n--- STEP 2: QUEUE THREE WRITES ---');

    for (const balance of [200, 300, 400]) {
      const result = await engine.update(testId, { balance });

      console.log(`Updated balance to ${balance}`);
      console.log('Copies written:', result.nodesWritten);
      console.log('Copies pending:', result.nodesPending);

      assert(
        result.nodesWritten.includes(1) &&
        result.nodesPending.includes(2),
        `Balance ${balance} saved on Node 1; Node 2 pending`
      );
    }

    // Verify the three pending logs from this run.
    console.log('\n--- STEP 3: VERIFY PENDING LOGS ---');

    const pending = await db.query(
      1,
      `SELECT log_id, operation, trans_id, target_node,
              row_data, status
       FROM replication_log
       WHERE trans_id = ?
         AND target_node = 2
         AND status = 'PENDING'
         AND log_id > ?
       ORDER BY log_id`,
      [testId, baselineLogId]
    );

    console.log('Pending logs found:', pending.length);

    assert(
      pending.length === 3,
      'Exactly three pending logs exist for this test run'
    );

    const loggedBalances = pending.map(log => {
      const row = typeof log.row_data === 'string'
        ? JSON.parse(log.row_data)
        : log.row_data;

      return Number(row.balance);
    });

    console.log('Logged balances:', loggedBalances);

    assert(
      JSON.stringify(loggedBalances) === JSON.stringify([200, 300, 400]),
      'Pending logs contain the correct values in order'
    );

    assert(
      await getBalance(1, testId) === 400,
      'Node 1 contains the latest balance (400)'
    );

    // Recover Node 2 and replay all pending logs.
    console.log('\n--- STEP 4: RECOVER NODE 2 ---');

    const recovery = await engine.recoverNode(2);
    console.log('Recovery result:', recovery);

    assert(
      recovery.replayed === 3,
      'Recovery replayed all three logs'
    );

    assert(
      recovery.pendingRemaining === 0,
      'No pending logs remain'
    );

    // Verify both replicas.
    console.log('\n--- STEP 5: VERIFY REPLICAS ---');

    const node1Balance = await getBalance(1, testId);
    const node2Balance = await getBalance(2, testId);

    console.log('Node 1 balance:', node1Balance);
    console.log('Node 2 balance:', node2Balance);

    assert(node1Balance === 400, 'Node 1 has the final balance');
    assert(node2Balance === 400, 'Node 2 has the final balance');

    assert(
      node1Balance === node2Balance,
      'Both replicas are consistent'
    );

    // Verify only the logs generated during this test run.
    const completed = await db.query(
      1,
      `SELECT log_id, operation, trans_id, target_node, status
       FROM replication_log
       WHERE trans_id = ?
         AND target_node = 2
         AND log_id > ?
       ORDER BY log_id`,
      [testId, baselineLogId]
    );

    console.log('Completed log records:', completed);
    console.log('Completed log count:', completed.length);

    assert(
      completed.length === 3,
      'All three log records remain'
    );

    assert(
      completed.every(log => log.status === 'DONE'),
      'All three replication logs are marked DONE'
    );

    console.log('\n========== A4 CHECKPOINT 2 SUMMARY ==========');
    console.log('Multiple queued writes: PASS');
    console.log('Replay order: PASS');
    console.log('Pending logs cleared: PASS');
    console.log('Replica consistency: PASS');
    console.log('Log completion: PASS');

  } finally {
    // Restore Node 2 if the test failed before recovery.
    if (db.simulatedDown[2]) {
      console.log('\nRestoring Node 2...');

      try {
        await engine.recoverNode(2);
      } catch (err) {
        console.error('Could not recover Node 2:', err.message);
      }
    }

    // Remove the temporary test transaction.
    if (testId !== null) {
      try {
        await engine.remove(testId);
        console.log('Test transaction cleaned up:', testId);
      } catch (err) {
        console.error('Cleanup failed:', err.message);
      }
    }

    console.log('Final node status:', await engine.getNodeStatus());
  }
}

main()
  .then(() => {
    console.log('\nTEST FINISHED.');
    process.exit(0);
  })
  .catch(err => {
    console.error('\nTEST FAILED:', err);
    process.exit(1);
  });
