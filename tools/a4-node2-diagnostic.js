require('dotenv').config();

const db = require('../src/engine/db');

async function main() {
    console.log('========== NODE 2 CONNECTION DIAGNOSTIC ==========');

    console.log('Node 2 host:', process.env.NODE2_HOST);
    console.log('Node 2 port:', process.env.NODE2_PORT);
    console.log('Database:', process.env.DB_NAME);
    console.log('Username:', process.env.DB_USER);

    try {
        const conn = await db.getConnection(2);

        console.log('PASS: MySQL connection established.');

        const [rows] = await conn.query('SELECT 1 AS test');
        console.log('Query result:', rows);

        conn.release();
    } catch (err) {
        console.log('CONNECTION FAILED');
        console.log('Error:', err.message);
        console.log('Cause code:', err.cause?.code);
        console.log('Cause message:', err.cause?.message);
    }

    process.exit(0);
}

main();