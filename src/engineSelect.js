//   default          -> fake engine in src/mock/engine.mock.js (no database needed)
//   USE_ENGINE=true  -> Pair A's real engine in src/engine/
const REQUIRED = ['search', 'getById', 'insert', 'update', 'remove', 'getReport', 'listReports', 'setIsolationLevel',
    'getIsolationLevel', 'failNode', 'recoverNode', 'getNodeStatus', 'getPendingLog', 'getCurrentNode'];
  const OPTIONAL = ['getFromNode', 'getNodeStats']; // asked of Pair A; features turn on when present
  
  let engine;
  if (process.env.USE_ENGINE === 'true') {
    engine = require('./engine');
    const missing = REQUIRED.filter((f) => typeof engine[f] !== 'function');
    if (missing.length) console.warn('[engineSelect] src/engine is missing:', missing.join(', '));
    const absent = OPTIONAL.filter((f) => typeof engine[f] !== 'function');
    if (absent.length) console.log('[engineSelect] optional functions not available yet:', absent.join(', '));
  } else {
    engine = require('./mock/engine.mock');
  }
  module.exports = engine;
  