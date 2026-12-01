
require('dotenv').config();

const engine = require('../src/engine');
const db = require('../src/engine/db');

const testDate = '1995-06-15';

async function run() {
  let testId = null;

  try {
    console.log('--- A3 TEST 2: REPLICATED WRITE-WRITE ---');

    // Create a test transaction through the actual engine.
    const inserted = await engine.insert({
      account_id: 999998,
      trans_date: testDate,
      type: 'Credit',
      amount: 1,
      balance: 100,
    });

    testId = inserted.trans_id;

    console.log('Inserted test record:', testId);
    console.log('Copies written:', inserted.nodesWritten);
    console.log('Copies pending:', inserted.nodesPending);

    // Launch two conflicting updates at the same time.
    console.log('\nLaunching two concurrent engine updates...');

    const results = await Promise.all([
      engine.update(testId, { balance: 200 }),
      engine.update(testId, { balance: 300 }),
    ]);

    console.log('Update 1 completed.');
    console.log('Update 2 completed.');

    console.log('\n--- VERIFYING REPLICAS ---');

    const node1Rows = await db.query(
      1,
      'SELECT * FROM trans WHERE trans_id = ?',
      [testId]
    );

    const node2Rows = await db.query(
      2,
      'SELECT * FROM trans WHERE trans_id = ?',
      [testId]
    );

    if (!node1Rows.length || !node2Rows.length) {
      throw new Error('Test record missing from one or both replicas.');
    }

    const node1 = node1Rows[0];
    const node2 = node2Rows[0];

    console.log('Node 1 balance:', node1.balance);
    console.log('Node 2 balance:', node2.balance);

    console.log('Node 1 account:', node1.account_id);
    console.log('Node 2 account:', node2.account_id);

    // Both updates set the same field to a valid competing value.
    const validBalances = [200, 300];
    const finalBalance = Number(node1.balance);

    if (!validBalances.includes(finalBalance)) {
      throw new Error('Unexpected final balance on Node 1: ' + finalBalance);
    }

    if (Number(node1.balance) !== Number(node2.balance)) {
      throw new Error('Replica balance mismatch!');
    }

    if (Number(node1.account_id) !== Number(node2.account_id)) {
      throw new Error('Replica account_id mismatch!');
    }

    console.log('\nREPLICATED WRITE-WRITE TEST PASSED.');
    console.log('Both replicas agree on the final record.');

    // Verify through the public engine API too.
    const finalRow = await engine.getById(testId);
    console.log('Engine final balance:', finalRow.balance);

  } catch (err) {
    console.error('\nTEST FAILED:', err);
    process.exitCode = 1;
  } finally {
    if (testId !== null) {
      try {
        await engine.remove(testId);
        console.log('\nTest record removed through the engine.');
      } catch (err) {
        console.error('\nCleanup through engine failed:', err.message);
        console.error('Manual cleanup trans_id:', testId);
      }
    }
  }
}

run();
