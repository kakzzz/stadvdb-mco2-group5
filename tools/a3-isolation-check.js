
require('dotenv').config();

const db = require('../src/engine/db');

const NODE = 2;
const ACCOUNT_ID = 999997;
const BASE_ID = 1500000000 + (Date.now() % 100000000);
const BASE_DATE = '1995-06-15';

const LEVELS = [
  'READ UNCOMMITTED',
  'READ COMMITTED',
  'REPEATABLE READ',
];

async function begin(conn, level) {
  await conn.query('SET SESSION innodb_lock_wait_timeout = 2');
  await conn.query(`SET TRANSACTION ISOLATION LEVEL ${level}`);
  await conn.beginTransaction();
}

async function insertRecord(id, balance = 100) {
  await db.query(
    NODE,
    `INSERT INTO trans
      (trans_id, account_id, trans_date, type, amount, balance)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [id, ACCOUNT_ID, BASE_DATE, 'Credit', 1, balance]
  );
}

async function cleanup(ids) {
  for (const id of ids) {
    try {
      await db.query(
        NODE,
        'DELETE FROM trans WHERE trans_id = ?',
        [id]
      );
    } catch (err) {
      console.error(`Cleanup failed for ${id}:`, err.message);
    }
  }
}

// TEST 1: DIRTY READ
async function testDirtyRead(level) {
  const writer = await db.getConnection(NODE);
  const reader = await db.getConnection(NODE);

  try {
    await begin(writer, 'READ COMMITTED');

    await writer.query(
      'UPDATE trans SET balance = 111 WHERE trans_id = ?',
      [BASE_ID]
    );

    await begin(reader, level);

    const [rows] = await reader.query(
      'SELECT balance FROM trans WHERE trans_id = ?',
      [BASE_ID]
    );

    const actual = Number(rows[0].balance);

    await reader.rollback();
    await writer.rollback();

    const expected = level === 'READ UNCOMMITTED' ? 111 : 100;
    const passed = actual === expected;

    console.log(
      `${level}: expected ${expected}, got ${actual} — ${passed ? 'PASS' : 'FAIL'}`
    );

    return passed;
  } finally {
    writer.release();
    reader.release();
  }
}

// TEST 2: NON-REPEATABLE READ
async function testNonRepeatableRead(level) {
  const reader = await db.getConnection(NODE);
  const writer = await db.getConnection(NODE);

  try {
    await begin(reader, level);

    const [firstRows] = await reader.query(
      'SELECT balance FROM trans WHERE trans_id = ?',
      [BASE_ID]
    );

    const first = Number(firstRows[0].balance);

    await begin(writer, 'READ COMMITTED');

    await writer.query(
      'UPDATE trans SET balance = 200 WHERE trans_id = ?',
      [BASE_ID]
    );

    await writer.commit();

    const [secondRows] = await reader.query(
      'SELECT balance FROM trans WHERE trans_id = ?',
      [BASE_ID]
    );

    const second = Number(secondRows[0].balance);

    await reader.rollback();

    const shouldChange = level !== 'REPEATABLE READ';
    const passed = shouldChange
      ? second === 200
      : second === first;

    console.log(
      `${level}: first=${first}, second=${second} — ${passed ? 'PASS' : 'FAIL'}`
    );

    return passed;
  } finally {
    try { await reader.rollback(); } catch {}
    try { await writer.rollback(); } catch {}
    reader.release();
    writer.release();
  }
}

// TEST 3: PHANTOM READ
async function testPhantomRead(level) {
  const reader = await db.getConnection(NODE);
  const writer = await db.getConnection(NODE);

  try {
    await begin(reader, level);

    const [firstRows] = await reader.query(
      'SELECT COUNT(*) AS total FROM trans WHERE account_id = ?',
      [ACCOUNT_ID]
    );

    const first = Number(firstRows[0].total);

    await begin(writer, 'READ COMMITTED');

   const phantomId = BASE_ID + LEVELS.indexOf(level) + 1;

    await writer.query(
        `INSERT INTO trans
        (trans_id, account_id, trans_date, type, amount, balance)
        VALUES (?, ?, ?, ?, ?, ?)`,
        [phantomId, ACCOUNT_ID, BASE_DATE, 'Credit', 1, 100]
    );

    await writer.commit();

    const [secondRows] = await reader.query(
      'SELECT COUNT(*) AS total FROM trans WHERE account_id = ?',
      [ACCOUNT_ID]
    );

    const second = Number(secondRows[0].total);

    await reader.rollback();

    const shouldSeePhantom = level !== 'REPEATABLE READ';
    const passed = shouldSeePhantom
      ? second === first + 1
      : second === first;

    console.log(
      `${level}: first=${first}, second=${second} — ${passed ? 'PASS' : 'FAIL'}`
    );

    return passed;
  } finally {
    try { await reader.rollback(); } catch {}
    try { await writer.rollback(); } catch {}
    reader.release();
    writer.release();
  }
}

// TEST 4: SERIALIZABLE LOCKING
async function testSerializable() {
  const reader = await db.getConnection(NODE);
  const writer = await db.getConnection(NODE);

  try {
    await begin(reader, 'SERIALIZABLE');

    await reader.query(
      'SELECT * FROM trans WHERE trans_id = ?',
      [BASE_ID]
    );

    await begin(writer, 'READ COMMITTED');

    try {
      await writer.query(
        'UPDATE trans SET balance = 250 WHERE trans_id = ?',
        [BASE_ID]
      );

      // If the update succeeds immediately, the expected
      // SERIALIZABLE locking behavior was not demonstrated.
      await writer.rollback();

      console.log('SERIALIZABLE: writer was not blocked — FAIL');
      return false;
    } catch (err) {
      if (err.code !== 'ER_LOCK_WAIT_TIMEOUT') throw err;

      await writer.rollback();

      console.log(
        'SERIALIZABLE: conflicting writer blocked — PASS'
      );

      return true;
    }
  } finally {
    try { await reader.rollback(); } catch {}
    try { await writer.rollback(); } catch {}
    reader.release();
    writer.release();
  }
}

async function run() {
  const results = [];

  try {
    console.log('Creating isolated test record...');
    await insertRecord(BASE_ID);

    for (const level of LEVELS) {
      console.log(`\n========== ${level} ==========`);

      console.log('\n--- DIRTY READ ---');
      results.push(await testDirtyRead(level));

      // Restore original value between tests.
      await db.query(
        NODE,
        'UPDATE trans SET balance = 100 WHERE trans_id = ?',
        [BASE_ID]
      );

      console.log('\n--- NON-REPEATABLE READ ---');
      results.push(await testNonRepeatableRead(level));

      await db.query(
        NODE,
        'UPDATE trans SET balance = 100 WHERE trans_id = ?',
        [BASE_ID]
      );

      console.log('\n--- PHANTOM READ ---');
      results.push(await testPhantomRead(level));
    }

    console.log('\n========== SERIALIZABLE ==========');
    results.push(await testSerializable());

    console.log('\n========== SUMMARY ==========');
    console.log(`Passed: ${results.filter(Boolean).length}`);
    console.log(`Failed: ${results.filter(x => !x).length}`);

    if (results.some(x => !x)) {
      process.exitCode = 1;
    }
  } catch (err) {
    console.error('\nISOLATION TEST ERROR:', err);
    process.exitCode = 1;
  } finally {
    await cleanup([
  BASE_ID,
  ...LEVELS.map((_, i) => BASE_ID + i + 1)
]);v
    console.log('\nTemporary records cleaned up.');
  }
}

run();
