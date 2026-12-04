// Swap to Pair A's real implementation by setting USE_MOCK=false
// and creating services/real.js that exports the same functions.
module.exports = process.env.USE_MOCK === 'false'
  ? require('./real')
  : require('./mock');
