const router = require('express').Router();
const engine = require('../engineSelect');
const { runOp, runConcurrency, copiesOf } = require('./simulation');

const levels = () => (Array.isArray(engine.ISOLATION_LEVELS) ? engine.ISOLATION_LEVELS : Object.values(engine.ISOLATION_LEVELS || {}));
const wrap = (fn) => async (req, res) => {
  try { res.json(await fn(req)); } catch (e) { res.json({ ok: false, error: e.message }); }
};

router.get('/status', wrap(async () => ({
  ok: true, node: engine.getCurrentNode(), status: await engine.getNodeStatus(),
  pending: await engine.getPendingLog(), level: await engine.getIsolationLevel(), canInspect: typeof engine.getFromNode === 'function'
})));
router.post('/node/:n/fail', wrap((req) => engine.failNode(Number(req.params.n))));
router.post('/node/:n/recover', wrap((req) => engine.recoverNode(Number(req.params.n))));
router.post('/isolation', wrap(async (req) => {
  if (levels().length && !levels().includes(req.body.level)) throw new Error('Unknown isolation level');
  return engine.setIsolationLevel(req.body.level);
}));
router.post('/update', wrap((req) => engine.update(req.body.id, { amount: req.body.amount })));
router.get('/copies/:id', wrap(async (req) => ({ ok: true, copies: await copiesOf(req.params.id) })));
// one transaction, used by the simulation to start work on THIS node's app
router.post('/op', async (req, res) => res.json(await runOp(req.body.kind, req.body.id, req.body.changes)));
router.post('/simulate/concurrency', wrap((req) => runConcurrency(req.body)));

module.exports = router;
