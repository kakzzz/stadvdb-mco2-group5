// db.js: connections to the 3 nodes, node up/down checks, and the isolation level.

const mysql = require('mysql2/promise');

// Which node this copy of the app runs on: 1, 2, 3, or 0 (a laptop, not a node).
const NODE_ID = Number(process.env.NODE_ID || 0);

const NODES = [1, 2, 3];

const ISOLATION_LEVELS = ['READ UNCOMMITTED', 'READ COMMITTED', 'REPEATABLE READ', 'SERIALIZABLE'];
let isolationLevel = process.env.ISOLATION_LEVEL || 'REPEATABLE READ';

// Nodes we pretend are offline (for the failure simulations).
const simulatedDown = { 1: false, 2: false, 3: false };

class NodeDownError extends Error {
  constructor(node, cause) {
    super(`Node ${node} is offline`);
    this.name = 'NodeDownError';
    this.node = node;
    this.cause = cause;
  }
}

// Error codes that mean "we lost the connection to the node".
const CONNECTION_ERRORS = new Set([
  'ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET', 'EHOSTUNREACH', 'ENOTFOUND',
  'PROTOCOL_CONNECTION_LOST', 'PROTOCOL_SEQUENCE_TIMEOUT', 'ER_SERVER_SHUTDOWN',
]);

function isConnectionError(err) {
  return err instanceof NodeDownError || CONNECTION_ERRORS.has(err && err.code);
}

const pools = {};

function getPool(n) {
  if (!pools[n]) {
    pools[n] = mysql.createPool({
      host: process.env[`NODE${n}_HOST`],
      port: Number(process.env[`NODE${n}_PORT`] || 3306),
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME || 'mco2',
      connectionLimit: 10,
      connectTimeout: 3000,
      dateStrings: true,     // keep dates as 'YYYY-MM-DD' strings
      decimalNumbers: true,  // return DECIMAL as numbers
      allowPublicKeyRetrieval: true //This is a workaround that permits RSA key retrieval without TLS. It's acceptable for this controlled test environment, but a trusted server public key is safer for production.
    });
  }
  return pools[n];
}

// Get one connection to node n, or throw NodeDownError.
// opts.force: used only by recovery, which must write to a node while users still see it as down.
async function getConnection(n, opts = {}) {
  if (simulatedDown[n] && !opts.force) throw new NodeDownError(n);
  try {
    return await getPool(n).getConnection();
  } catch (err) {
    throw new NodeDownError(n, err);
  }
}

// Run one query on node n (no transaction). Throws NodeDownError if offline.
async function query(n, sql, params = []) {
  const conn = await getConnection(n);
  try {
    const [rows] = await conn.query(sql, params);
    return rows;
  } catch (err) {
    if (isConnectionError(err)) throw new NodeDownError(n, err);
    throw err;
  } finally {
    conn.release();
  }
}

async function isUp(n) {
  if (simulatedDown[n]) return false;
  try {
    await query(n, 'SELECT 1');
    return true;
  } catch {
    return false;
  }
}

// Open a transaction on node n using the current isolation level.
async function begin(n, opts = {}) {
  const conn = await getConnection(n, opts);
  try {
    await conn.query(`SET TRANSACTION ISOLATION LEVEL ${isolationLevel}`);
    await conn.query('SET SESSION innodb_lock_wait_timeout = 10');
    await conn.beginTransaction();
    return conn;
  } catch (err) {
    conn.release();
    if (isConnectionError(err)) throw new NodeDownError(n, err);
    throw err;
  }
}

function setIsolationLevel(level) {
  if (!ISOLATION_LEVELS.includes(level)) throw new Error('Unknown isolation level: ' + level);
  isolationLevel = level;
}

function getIsolationLevel() {
  return isolationLevel;
}

module.exports = {
  NODE_ID, NODES, ISOLATION_LEVELS, simulatedDown,
  NodeDownError, isConnectionError,
  getConnection, query, isUp, begin,
  setIsolationLevel, getIsolationLevel,
};
