
require('dotenv').config();

const engine = require('../src/engine');
const db = require('../src/engine/db');

const assert = (condition, message) => {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
};

async function getRow(node, id) {
  const rows = await db.query(
    node,
    'SELECT * FROM trans WHERE trans_id = ?',
    [id]
  );

  return rows.length ? rows[0] : null;
}

async function main() {
  let testId = null;
  let baselineLogId = 0;
  let originalBegin = null;

  try {
    console.log('\n========== A4 INTERRUPTED RECOVERY ==========\n');

    const initialStatus = await engine.getNodeStatus();
    console.log('Initial node status:', initialStatus);

    assert(
      initialStatus[1] === 'up' && initialStatus[2] === 'up',
      'Required nodes are online'
    );

    // Capture the replication log checkpoint.
    const baseline = await db.query(
      1,
      `SELECT COALESCE(MAX(log_id), 0) AS last_log_id
       FROM replication_log`
    );

    baselineLogId = Number(baseline[0].last_log_id);

    console.log('Replication log checkpoint:', baselineLogId);

    // Create the test transaction.
    const inserted = await engine.insert({
      account_id: 90000004,
      trans_date: '1995-09-15',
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

    // Queue three updates.
    console.log('\n--- STEP 2: QUEUE THREE UPDATES ---');

    for (const balance of [200, 300, 400]) {
      const result = await engine.update(testId, { balance });

      console.log(`Updated balance to ${balance}`);
      console.log('Copies written:', result.nodesWritten);
      console.log('Copies pending:', result.nodesPending);

      assert(
        result.nodesWritten.includes(1) &&
        result.nodesPending.includes(2),
        `Balance ${balance} queued for Node 2`
      );
    }

    // Verify all three writes are pending.
    const pendingBefore = await db.query(
      1,
      `SELECT log_id, operation, trans_id, status
       FROM replication_log
       WHERE target_node = 2
         AND trans_id = ?
         AND log_id > ?
       ORDER BY log_id`,
      [testId, baselineLogId]
    );

    console.log('Pending logs before recovery:', pendingBefore);

    assert(
      pendingBefore.length === 3,
      'Exactly three pending operations exist'
    );

    assert(
      pendingBefore.every(log => log.status === 'PENDING'),
      'All three operations are pending'
    );

    // Inject a failure on the second recovery transaction.
    console.log('\n--- STEP 3: INTERRUPT RECOVERY ---');

    originalBegin = db.begin;

    let beginCalls = 0;
    let injectedFailure = false;

    db.begin = async function (node, opts) {
      if (Number(node) === 2) {
        beginCalls++;

        if (beginCalls === 2) {
          injectedFailure = true;

          console.log(
            'INJECTED FAILURE: Simulating Node 2 connection loss before operation 2.'
          );

          throw new db.NodeDownError(2);
        }
      }

      return originalBegin.call(db, node, opts);
    };

    let interruptedRecoveryFailed = false;

    try {
      await engine.recoverNode(2);
    } catch (err) {
      interruptedRecoveryFailed = true;
      console.log('Recovery interrupted as expected:', err.message);
    } finally {
      // Always restore the real database function.
      db.begin = originalBegin;
      originalBegin = null;
    }

    assert(
      injectedFailure,
      'Failure injection occurred during the second replay'
    );

    assert(
      interruptedRecoveryFailed,
      'First recovery was interrupted as expected'
    );

    assert(
      db.simulatedDown[2] === true,
      'Node 2 remains marked offline after interrupted recovery'
    );

    // Check log progress after interruption.
    console.log('\n--- STEP 4: VERIFY PARTIAL RECOVERY ---');

    const partialLogs = await db.query(
      1,
      `SELECT log_id, operation, trans_id, status
       FROM replication_log
       WHERE target_node = 2
         AND trans_id = ?
         AND log_id > ?
       ORDER BY log_id`,
      [testId, baselineLogId]
    );

    console.log('Logs after interruption:', partialLogs);

    const doneLogs = partialLogs.filter(log => log.status === 'DONE');
    const pendingLogs = partialLogs.filter(log => log.status === 'PENDING');

    assert(
      doneLogs.length === 1,
      'First operation was committed and marked DONE'
    );

    assert(
      pendingLogs.length === 2,
      'Two remaining operations are still pending'
    );

    // Retry recovery.
    console.log('\n--- STEP 5: RETRY RECOVERY ---');

    const retryRecovery = await engine.recoverNode(2);

    console.log('Retry recovery result:', retryRecovery);

    assert(
      retryRecovery.replayed === 2,
      'Retry replays only the two remaining operations'
    );

    assert(
      retryRecovery.pendingRemaining === 0,
      'No pending operations remain after retry'
    );

    // Verify both replicas.
    console.log('\n--- STEP 6: VERIFY REPLICA CONSISTENCY ---');

    const node1Row = await getRow(1, testId);
    const node2Row = await getRow(2, testId);

    console.log('Node 1 balance:', node1Row && node1Row.balance);
    console.log('Node 2 balance:', node2Row && node2Row.balance);

    assert(
      node1Row !== null && node2Row !== null,
      'Transaction exists on both replicas'
    );

    assert(
      Number(node1Row.balance) === 400 &&
      Number(node2Row.balance) === 400,
      'Both replicas contain the final balance of 400'
    );

    // Verify all log records.
    console.log('\n--- STEP 7: VERIFY FINAL REPLICATION LOGS ---');

    const finalLogs = await db.query(
      1,
      `SELECT log_id, operation, trans_id, target_node, status
       FROM replication_log
       WHERE target_node = 2
         AND trans_id = ?
         AND log_id > ?
       ORDER BY log_id`,
      [testId, baselineLogId]
    );

    console.log('Final logs:', finalLogs);

    assert(
      finalLogs.length === 3,
      'All three replication logs remain'
    );

    assert(
      finalLogs.every(log => log.status === 'DONE'),
      'All three replication logs are marked DONE'
    );

    // Confirm recovery is now idempotent too.
    console.log('\n--- STEP 8: VERIFY RECOVERY AFTER RETRY ---');

    const finalRecovery = await engine.recoverNode(2);

    console.log('Final recovery result:', finalRecovery);

    assert(
      finalRecovery.replayed === 0,
      'Another recovery replays zero operations'
    );

    assert(
      finalRecovery.pendingRemaining === 0,
      'No pending logs reappear'
    );

    console.log('\n========== A4 CHECKPOINT 5 SUMMARY ==========');
    console.log('Interrupted recovery: PASS');
    console.log('Partial progress preserved: PASS');
    console.log('Remaining operations replayed: PASS');
    console.log('Replica consistency: PASS');
    console.log('Replication log completion: PASS');
    console.log('Repeated recovery: PASS');

  } finally {
    // Restore db.begin if an unexpected error occurred during injection.
    if (originalBegin) {
      db.begin = originalBegin;
    }

    // Restore Node 2 if necessary.
    if (db.simulatedDown[2]) {
      console.log('\nRestoring Node 2...');

      try {
        await engine.recoverNode(2);
      } catch (err) {
        console.error('Could not recover Node 2:', err.message);
      }
    }

    // Clean up the test transaction.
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
