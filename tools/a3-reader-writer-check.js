
require('dotenv').config();

const engine = require('../src/engine');
const db = require('../src/engine/db');

const TEST_LEVELS = [
  'READ COMMITTED',
  'REPEATABLE READ',
];

async function testReaderWriter(level) {
  let testId = null;
  let reader = null;

  try {
    console.log(`\n========== ${level} ==========`);

    // Create a replicated test record.
    const inserted = await engine.insert({
      account_id: 999996,
      trans_date: '1995-06-15',
      type: 'Credit',
      amount: 1,
      balance: 100,
    });

    testId = inserted.trans_id;

    console.log('Test record:', testId);
    console.log('Copies written:', inserted.nodesWritten);

    // Configure the engine's writer transactions.
    await engine.setIsolationLevel(level);

    // Start a separate reader transaction on Node 1.
    reader = await db.begin(1);

    const [firstRows] = await reader.query(
      'SELECT balance FROM trans WHERE trans_id = ?',
      [testId]
    );

    const firstRead = Number(firstRows[0].balance);

    console.log('Reader first read:', firstRead);

    // Writer updates through the actual replicated engine.
    console.log('Launching replicated engine update...');

    const updated = await engine.update(testId, {
      balance: 200,
    });

    console.log('Writer completed.');
    console.log('Writer copies:', updated.nodesWritten);

    // Reader reads again inside its original transaction.
    const [secondRows] = await reader.query(
      'SELECT balance FROM trans WHERE trans_id = ?',
      [testId]
    );

    const secondRead = Number(secondRows[0].balance);

    console.log('Reader second read:', secondRead);

    // Expected snapshot behavior.
    const expected = level === 'REPEATABLE READ' ? 100 : 200;

    if (secondRead !== expected) {
      throw new Error(
        `Expected reader to see ${expected}, got ${secondRead}`
      );
    }

    console.log('Reader isolation behavior: PASS');

    await reader.rollback();
    reader.release();
    reader = null;

    // Verify both physical replicas after the writer committed.
    const node1 = await db.query(
      1,
      'SELECT balance FROM trans WHERE trans_id = ?',
      [testId]
    );

    const node2 = await db.query(
      2,
      'SELECT balance FROM trans WHERE trans_id = ?',
      [testId]
    );

    const balance1 = Number(node1[0].balance);
    const balance2 = Number(node2[0].balance);

    console.log('Node 1 final balance:', balance1);
    console.log('Node 2 final balance:', balance2);

    if (balance1 !== 200 || balance2 !== 200) {
      throw new Error('Replica consistency check failed.');
    }

    console.log(`${level} READER-WRITER TEST PASSED.`);

  } finally {
    if (reader) {
      try { await reader.rollback(); } catch {}
      reader.release();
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
  }
}

async function run() {
  let passed = 0;
  let failed = 0;

  try {
    for (const level of TEST_LEVELS) {
      try {
        await testReaderWriter(level);
        passed++;
      } catch (err) {
        failed++;
        console.error(`\n${level} FAILED:`, err.message);
      }
    }
  } finally {
    // Restore the engine's original default.
    await engine.setIsolationLevel('REPEATABLE READ');

    console.log('\n========== A3 CHECKPOINT 4 SUMMARY ==========');
    console.log('Passed:', passed);
    console.log('Failed:', failed);
    console.log('Isolation level restored to:', await engine.getIsolationLevel());
  }

  if (failed > 0) process.exitCode = 1;
}

run();
