// Open a READ transaction on one node, using the engine's current isolation level.
// Isolation levels only matter for reads that stay inside a transaction.
const engine = require('../engineSelect');

async function beginReader(n) {
  if (typeof engine.beginReader === 'function') return engine.beginReader(n);
  const db = require('../engine/db');
  const conn = await db.begin(Number(n));
  return {
    read: async (id) => {
      const [rows] = await conn.query('SELECT * FROM trans WHERE trans_id = ?', [Number(id)]);
      return rows[0] || null;
    },
    end: async () => { try { await conn.commit(); } finally { conn.release(); } }
  };
}
module.exports = { beginReader };
