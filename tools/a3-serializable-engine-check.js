
require('dotenv').config();

const engine = require('../src/engine');
const db = require('../src/engine/db');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function run() {
  let testId = null;
  let reader = null;
  let writerPromise = null;

  try {
    console.log('========== SERIALIZABLE ENGINE TEST ==========');

    const inserted = await engine.insert({
      account_id: 999995,
      trans_date: '1995-06-16',
      type: 'Credit',
      amount: 1,
      balance: 100,
    });

    testId = inserted.trans_id;
    console.log('Test record:', testId);
    console.log('Copies written:', inserted.nodesWritten);

    // Configure both the reader and engine writer.
    await engine.setIsolationLevel('SERIALIZABLE');

    // Start a reader transaction on Node 2.
    reader = await db.begin(2);

    const [rows] = await reader.query(
      'SELECT balance FROM trans WHERE trans_id = ?',
      [testId]
    );

    console.log('Reader acquired shared lock. Balance:', rows[0].balance);

    // Launch the actual replicated engine update.
    console.log('Launching replicated writer...');

    let writerFinished = false;

    writerPromise = engine.update(testId, { balance: 200 }).then(
      result => {
        writerFinished = true;
        return { ok: true, result };
      },
      error => {
        writerFinished = true;
        return { ok: false, error };
      }
    );

    // Give the writer time to reach the locked Node 2 row.
    await sleep(1000);

    if (writerFinished) {
      const outcome = await writerPromise;

      if (!outcome.ok) throw outcome.error;

      throw new Error(
        'Writer completed before the SERIALIZABLE reader committed.'
      );
    }

    console.log('Writer is blocked by the reader: PASS');

    // Release the shared lock.
    console.log('Committing reader transaction...');
    await reader.commit();
    reader.release();
    reader = null;

    // Writer should now finish.
    const outcome = await writerPromise;

    if (!outcome.ok) throw outcome.error;

    console.log('Writer completed after reader commit.');
    console.log('Writer copies:', outcome.result.nodesWritten);

    // Verify both replicas.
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

    console.log('SERIALIZABLE READER-WRITER TEST PASSED.');

  } finally {
    if (reader) {
      try { await reader.rollback(); } catch {}
      reader.release();
    }

    // If an update was launched, wait for its result before cleanup.
    if (writerPromise) {
      await writerPromise;
    }

    await engine.setIsolationLevel('REPEATABLE READ');

    if (testId !== null) {
      try {
        await engine.remove(testId);
        console.log('Test record removed:', testId);
      } catch (err) {
        console.error('Cleanup failed:', err.message);
        console.error('Manual cleanup ID:', testId);
      }
    }

    console.log('Isolation level restored to:', await engine.getIsolationLevel());
  }
}

run().catch(err => {
  console.error('\nSERIALIZABLE TEST FAILED:', err.message);
  process.exitCode = 1;
});
