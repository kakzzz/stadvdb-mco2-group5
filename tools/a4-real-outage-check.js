require('dotenv').config();

const engine = require('../src/engine');

async function main() {
    console.log('========== A4 REAL NODE OUTAGE ==========');

    const initialStatus = await engine.getNodeStatus();
    console.log('Node status before write:', initialStatus);

    if (initialStatus[2] !== 'down') {
        throw new Error('Node 2 is not confirmed down. Aborting test.');
    }

    console.log('PASS: Node 2 is actually unavailable to the engine.');

    const result = await engine.insert({
        account_id: 999999,
        trans_date: '1995-06-15',
        type: 'Credit',
        amount: 500,
        balance: 500
    });

    console.log('Insert result:', result);

    if (!result.nodesWritten.includes(1)) {
        throw new Error('Transaction was not written to Node 1.');
    }

    if (!result.nodesPending.includes(2)) {
        throw new Error('Node 2 was not marked pending.');
    }

    console.log('PASS: Write succeeded on Node 1.');
    console.log('PASS: Node 2 replication is pending.');

    const node1Rows = await engine.getById(result.trans_id);
    console.log('Node 1 record:', node1Rows);

    console.log('TEST FINISHED.');
    console.log('Transaction ID:', result.trans_id);
    console.log('Keep this ID for the recovery test.');

    process.exit(0);
}

main().catch(err => {
    console.error('TEST FAILED:', err);
    process.exit(1);
});