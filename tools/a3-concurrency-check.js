
require('dotenv').config();

const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.NODE2_HOST,
  port: Number(process.env.NODE2_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME || 'mco2',
  connectionLimit: 5,
  connectTimeout: 5000,
  decimalNumbers: true,
});

const transId = 20_000_000 + (Date.now() % 9_000_000);
const testDate = '1995-06-15';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function begin(conn, isolation = 'REPEATABLE READ') {
  await conn.query(`SET TRANSACTION ISOLATION LEVEL ${isolation}`);
  await conn.beginTransaction();
}

async function run() {
  let c1, c2;

  try {
    console.log('Creating isolated A3 test record:', transId);

    await pool.query(
      `INSERT INTO trans
       (trans_id, account_id, trans_date, type, amount, balance)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [transId, 999999, testDate, 'Credit', 1, 0]
    );

    // TEST 1: READ-READ
    console.log('\n--- TEST 1: READ-READ ---');

    c1 = await pool.getConnection();
    c2 = await pool.getConnection();

    await begin(c1);
    await begin(c2);

    const start = Date.now();

    const [r1, r2] = await Promise.all([
      c1.query('SELECT * FROM trans WHERE trans_id = ?', [transId]),
      c2.query('SELECT * FROM trans WHERE trans_id = ?', [transId]),
    ]);

    console.log('Reader 1:', r1[0][0]?.balance);
    console.log('Reader 2:', r2[0][0]?.balance);
    console.log('Concurrent reads completed in:', Date.now() - start, 'ms');

    await c1.commit();
    await c2.commit();

    c1.release();
    c2.release();
    c1 = c2 = null;

    // TEST 2: WRITE-WRITE
    console.log('\n--- TEST 2: WRITE-WRITE ---');

    c1 = await pool.getConnection();
    c2 = await pool.getConnection();

    await begin(c1);
    await begin(c2);

    // Writer 1 acquires the row lock first.
    await c1.query(
      'SELECT * FROM trans WHERE trans_id = ? FOR UPDATE',
      [transId]
    );

    console.log('Writer 1 acquired the row lock.');

    // Writer 2 attempts to acquire the same lock.
    const writer2Lock = c2.query(
      'SELECT * FROM trans WHERE trans_id = ? FOR UPDATE',
      [transId]
    );

    await sleep(1000);

    // Writer 1 increments the balance and commits.
    await c1.query(
      'UPDATE trans SET balance = balance + 1 WHERE trans_id = ?',
      [transId]
    );

    await c1.commit();
    c1.release();
    c1 = null;

    console.log('Writer 1 committed.');

    // Writer 2 should now acquire the released lock.
    await writer2Lock;

    console.log('Writer 2 acquired the lock after Writer 1.');

    await c2.query(
      'UPDATE trans SET balance = balance + 1 WHERE trans_id = ?',
      [transId]
    );

    await c2.commit();
    c2.release();
    c2 = null;

    const [finalRows] = await pool.query(
      'SELECT balance FROM trans WHERE trans_id = ?',
      [transId]
    );

    console.log('Final balance:', finalRows[0].balance);

    if (Number(finalRows[0].balance) !== 2) {
      throw new Error(
        `WRITE-WRITE TEST FAILED: expected balance 2, got ${finalRows[0].balance}`
      );
    }

    console.log('WRITE-WRITE TEST PASSED.');

    console.log('\n--- A3 CHECKPOINT 1 COMPLETE ---');
  } catch (err) {
    console.error('\nA3 TEST FAILED:', err);
    process.exitCode = 1;
  } finally {
    if (c1) {
      try { await c1.rollback(); } catch {}
      c1.release();
    }

    if (c2) {
      try { await c2.rollback(); } catch {}
      c2.release();
    }

    try {
      await pool.query('DELETE FROM trans WHERE trans_id = ?', [transId]);
      console.log('Test record cleaned up.');
    } catch (err) {
      console.error('Cleanup failed:', err.message);
      console.error('Manual cleanup trans_id:', transId);
    }

    await pool.end();
  }
}

run();
