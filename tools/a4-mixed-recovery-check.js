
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
  let firstId = null;
  let secondId = null;
  let baselineLogId = 0;

  try {
    console.log('\n========== A4 MIXED OPERATION RECOVERY ==========\n');

    const status = await engine.getNodeStatus();
    console.log('Initial node status:', status);

    assert(
      status[1] === 'up' && status[2] === 'up',
      'Required nodes are online'
    );

    // Record the starting replication log ID.
    const baseline = await db.query(
      1,
      `SELECT COALESCE(MAX(log_id), 0) AS last_log_id
       FROM replication_log`
    );

    baselineLogId = Number(baseline[0].last_log_id);

    // Create the first record.
    const first = await engine.insert({
      account_id: 90000001,
      trans_date: '1995-06-15',
      type: 'Credit',
      amount: 100,
      balance: 100,
    });

    firstId = first.trans_id;

    console.log('First transaction:', firstId);

    assert(
      first.nodesWritten.includes(1) &&
      first.nodesWritten.includes(2),
      'First transaction replicated to both nodes'
    );

    // Take Node 2 offline.
    console.log('\n--- STEP 1: TAKE NODE 2 OFFLINE ---');

    await engine.failNode(2);

    console.log('Node 2 marked offline.');

    // UPDATE first record.
    console.log('\n--- STEP 2: UPDATE FIRST RECORD ---');

    const update1 = await engine.update(firstId, {
      balance: 200,
    });

    assert(
      update1.nodesWritten.includes(1) &&
      update1.nodesPending.includes(2),
      'UPDATE queued for Node 2'
    );

    // INSERT second record.
    console.log('\n--- STEP 3: INSERT SECOND RECORD ---');

    const second = await engine.insert({
      account_id: 90000002,
      trans_date: '1995-07-20',
      type: 'Credit',
      amount: 500,
      balance: 500,
    });

    secondId = second.trans_id;

    console.log('Second transaction:', secondId);

    assert(
      second.nodesWritten.includes(1) &&
      second.nodesPending.includes(2),
      'INSERT queued for Node 2'
    );

    // UPDATE second record.
    console.log('\n--- STEP 4: UPDATE SECOND RECORD ---');

    const update2 = await engine.update(secondId, {
      balance: 600,
    });

    assert(
      update2.nodesWritten.includes(1) &&
      update2.nodesPending.includes(2),
      'Second UPDATE queued for Node 2'
    );

    // DELETE first record.
    console.log('\n--- STEP 5: DELETE FIRST RECORD ---');

    const deletion = await engine.remove(firstId);

    assert(
      deletion.nodesWritten.includes(1) &&
      deletion.nodesPending.includes(2),
      'DELETE queued for Node 2'
    );

    // Verify four pending operations.
    console.log('\n--- STEP 6: VERIFY PENDING OPERATIONS ---');

    const pending = await db.query(
      1,
      `SELECT log_id, operation, trans_id, target_node, status
       FROM replication_log
       WHERE target_node = 2
         AND status = 'PENDING'
         AND log_id > ?
       ORDER BY log_id`,
      [baselineLogId]
    );

    console.log('Pending operations:', pending);

    assert(
      pending.length === 4,
      'Exactly four pending operations exist'
    );

    const operations = pending.map(log => log.operation);

    assert(
      JSON.stringify(operations) ===
        JSON.stringify(['UPDATE', 'INSERT', 'UPDATE', 'DELETE']),
      'Operations are queued in the correct order'
    );

    // Confirm Node 1 already reflects the final state.
    assert(
      await getRow(1, firstId) === null,
      'Deleted record is absent from Node 1'
    );

    const secondNode1 = await getRow(1, secondId);

    assert(
      secondNode1 !== null &&
      Number(secondNode1.balance) === 600,
      'Second record has balance 600 on Node 1'
    );

    // Recover Node 2.
    console.log('\n--- STEP 7: RECOVER NODE 2 ---');

    const recovery = await engine.recoverNode(2);

    console.log('Recovery result:', recovery);

    assert(
      recovery.replayed === 4,
      'All four operations were replayed'
    );

    assert(
      recovery.pendingRemaining === 0,
      'No pending logs remain'
    );

    // Verify Node 2.
    console.log('\n--- STEP 8: VERIFY RECOVERED NODE ---');

    const firstNode2 = await getRow(2, firstId);
    const secondNode2 = await getRow(2, secondId);

    assert(
      firstNode2 === null,
      'Deleted record is absent from Node 2'
    );

    assert(
      secondNode2 !== null &&
      Number(secondNode2.balance) === 600,
      'Second record has balance 600 on Node 2'
    );

    // Verify completed logs.
    console.log('\n--- STEP 9: VERIFY REPLICATION LOGS ---');

    const completed = await db.query(
      1,
      `SELECT log_id, operation, trans_id, target_node, status
       FROM replication_log
       WHERE target_node = 2
         AND log_id > ?
       ORDER BY log_id`,
      [baselineLogId]
    );

    console.log('Completed operations:', completed);

    assert(
      completed.length === 4,
      'All four log records remain'
    );

    assert(
      completed.every(log => log.status === 'DONE'),
      'All four log records are marked DONE'
    );

    console.log('\n========== A4 CHECKPOINT 3 SUMMARY ==========');
    console.log('UPDATE recovery: PASS');
    console.log('INSERT recovery: PASS');
    console.log('DELETE recovery: PASS');
    console.log('Operation ordering: PASS');
    console.log('Replica consistency: PASS');
    console.log('Replication log completion: PASS');

  } finally {
    // Restore Node 2 if necessary.
    if (db.simulatedDown[2]) {
      console.log('\nRestoring Node 2...');

      try {
        await engine.recoverNode(2);
      } catch (err) {
        console.error('Could not recover Node 2:', err.message);
      }
    }

    // Clean up any remaining test records.
    for (const id of [firstId, secondId]) {
      if (id !== null) {
        try {
          const existing = await engine.getById(id);

          if (existing) {
            await engine.remove(id);
          }

          console.log('Cleaned up transaction:', id);
        } catch (err) {
          console.error(`Cleanup failed for ${id}:`, err.message);
        }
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
