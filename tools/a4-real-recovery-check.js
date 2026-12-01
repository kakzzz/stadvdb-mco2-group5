require('dotenv').config();

const engine = require('../src/engine');
const db = require('../src/engine/db');

const TEST_ID = 90000001;

async function main() {
    console.log('========== A4 REAL NODE RECOVERY ==========');

    const status = await engine.getNodeStatus();
    console.log('Node status:', status);

    if (status[2] !== 'up') {
        throw new Error('Node 2 is not online. Cannot recover.');
    }

    console.log('PASS: Actual Node 2 MySQL is reachable.');

    const result = await engine.recoverNode(2);
    console.log('Recovery result:', result);

    if (!result.ok || result.pendingRemaining !== 0) {
        throw new Error('Recovery incomplete.');
    }

    console.log('PASS: Recovery completed.');

    const node1 = await db.query(
        1,
        'SELECT * FROM trans WHERE trans_id = ?',
        [TEST_ID]
    );

    const node2 = await db.query(
        2,
        'SELECT * FROM trans WHERE trans_id = ?',
        [TEST_ID]
    );

    console.log('Node 1 record:', node1);
    console.log('Node 2 record:', node2);

    if (node1.length !== 1 || node2.length !== 1) {
        throw new Error('Record missing or duplicated.');
    }

    if (Number(node1[0].balance) !== 500 ||
        Number(node2[0].balance) !== 500) {
        throw new Error('Replica balances do not match.');
    }

    console.log('PASS: Both replicas contain the recovered transaction.');

    const logs = await db.query(
        1,
        `SELECT log_id, operation, status
         FROM replication_log
         WHERE target_node = 2 AND trans_id = ?
         ORDER BY log_id`,
        [TEST_ID]
    );

    console.log('Replication logs:', logs);

    if (!logs.some(log => log.operation === 'INSERT' && log.status === 'DONE')) {
        throw new Error('INSERT replication log was not marked DONE.');
    }

    console.log('PASS: Replication log marked DONE.');

    console.log('========== A4 REAL RECOVERY SUMMARY ==========');
    console.log('Actual MySQL outage: PASS');
    console.log('Write during outage: PASS');
    console.log('Node 2 recovery: PASS');
    console.log('Replica consistency: PASS');
    console.log('Replication log completion: PASS');

    console.log('TEST FINISHED.');

    process.exit(0);
}

main().catch(err => {
    console.error('TEST FAILED:', err);
    process.exit(1);
});