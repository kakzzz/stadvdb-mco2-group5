
require('dotenv').config();

const engine = require('../src/engine');
const db = require('../src/engine/db');

const assert = (condition, message) => {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
};

async function getRows(node, id) {
  return db.query(
    node,
    'SELECT * FROM trans WHERE trans_id = ?',
    [id]
  );
}

async function main() {
  let testId = null;
  let baselineLogId = 0;

  try {
    console.log('\n========== A4 RECOVERY IDEMPOTENCY ==========\n');

    const initialStatus = await engine.getNodeStatus();
    console.log('Initial node status:', initialStatus);

    assert(
      initialStatus[1] === 'up' && initialStatus[2] === 'up',
      'Required nodes are online'
    );

    // Capture the log checkpoint BEFORE creating test data.
    const baseline = await db.query(
      1,
      `SELECT COALESCE(MAX(log_id), 0) AS last_log_id
       FROM replication_log`
    );

    baselineLogId = Number(baseline[0].last_log_id);

    console.log('Replication log checkpoint:', baselineLogId);

    // Create a test record replicated to Nodes 1 and 2.
    const inserted = await engine.insert({
      account_id: 90000003,
      trans_date: '1995-08-15',
      type: 'Credit',
      amount: 100,
      balance: 100,
    });

    testId = inserted.trans_id;

    console.log('Test transaction:', testId);

    assert(
      inserted.nodesWritten.includes(1) &&
      inserted.nodesWritten.includes(2),
      'Initial transaction replicated to both nodes'
    );

    // Take Node 2 offline.
    console.log('\n--- STEP 1: TAKE NODE 2 OFFLINE ---');

    await engine.failNode(2);

    console.log('Node 2 marked offline.');

    // Update while Node 2 is offline.
    console.log('\n--- STEP 2: CREATE A PENDING WRITE ---');

    const update = await engine.update(testId, {
      balance: 250,
    });

    assert(
      update.nodesWritten.includes(1) &&
      update.nodesPending.includes(2),
      'Update saved on Node 1 and queued for Node 2'
    );

    const pendingBefore = await db.query(
      1,
      `SELECT log_id, operation, trans_id, status
       FROM replication_log
       WHERE target_node = 2
         AND trans_id = ?
         AND log_id > ?
         AND status = 'PENDING'`,
      [testId, baselineLogId]
    );

    console.log('Pending logs before recovery:', pendingBefore);

    assert(
      pendingBefore.length === 1,
      'Exactly one pending log exists'
    );

    // First recovery.
    console.log('\n--- STEP 3: FIRST RECOVERY ---');

    const firstRecovery = await engine.recoverNode(2);

    console.log('First recovery result:', firstRecovery);

    assert(
      firstRecovery.replayed === 1,
      'First recovery replays exactly one operation'
    );

    assert(
      firstRecovery.pendingRemaining === 0,
      'No pending logs remain after first recovery'
    );

    // Check both copies.
    const node1AfterFirst = await getRows(1, testId);
    const node2AfterFirst = await getRows(2, testId);

    assert(
      node1AfterFirst.length === 1 &&
      node2AfterFirst.length === 1,
      'Exactly one copy exists on each node after recovery'
    );

    assert(
      Number(node1AfterFirst[0].balance) === 250 &&
      Number(node2AfterFirst[0].balance) === 250,
      'Both replicas have balance 250'
    );

    // Second recovery without any new writes.
    console.log('\n--- STEP 4: SECOND RECOVERY ---');

    const secondRecovery = await engine.recoverNode(2);

    console.log('Second recovery result:', secondRecovery);

    assert(
      secondRecovery.replayed === 0,
      'Second recovery replays zero operations'
    );

    assert(
      secondRecovery.pendingRemaining === 0,
      'No pending logs appear after second recovery'
    );

    // Verify that the second recovery did not change the data.
    console.log('\n--- STEP 5: VERIFY DATA AFTER SECOND RECOVERY ---');

    const node1AfterSecond = await getRows(1, testId);
    const node2AfterSecond = await getRows(2, testId);

    assert(
      node1AfterSecond.length === 1 &&
      node2AfterSecond.length === 1,
      'No duplicate records were created'
    );

    assert(
      Number(node1AfterSecond[0].balance) === 250 &&
      Number(node2AfterSecond[0].balance) === 250,
      'Both replicas retain balance 250'
    );

    // Verify only the replication log created by THIS test.
    console.log('\n--- STEP 6: VERIFY REPLICATION LOG ---');

    const logs = await db.query(
      1,
      `SELECT log_id, operation, trans_id, target_node, status
       FROM replication_log
       WHERE target_node = 2
         AND trans_id = ?
         AND log_id > ?
       ORDER BY log_id`,
      [testId, baselineLogId]
    );

    console.log('Replication logs:', logs);

    assert(
      logs.length === 1,
      'Exactly one replication log exists for this test'
    );

    assert(
      logs[0].operation === 'UPDATE',
      'Replication log records the UPDATE operation'
    );

    assert(
      logs[0].status === 'DONE',
      'Replication log remains DONE'
    );

    console.log('\n========== A4 CHECKPOINT 4 SUMMARY ==========');
    console.log('First recovery: PASS');
    console.log('Second recovery: PASS');
    console.log('No duplicate records: PASS');
    console.log('Replica consistency: PASS');
    console.log('Replication log integrity: PASS');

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

    // Remove the test record.
    if (testId !== null) {
      try {
        const existing = await engine.getById(testId);

        if (existing) {
          await engine.remove(testId);
        }

        console.log('Cleaned up transaction:', testId);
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
