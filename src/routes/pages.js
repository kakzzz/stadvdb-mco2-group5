const router = require('express').Router();
const engine = require('../engineSelect');

const COLUMNS = ['trans_id', 'account_id', 'trans_date', 'type', 'amount', 'balance'];
const typeOptions = (selected) => (engine.TYPES || ['Credit', 'Debit (Withdrawal)', 'VYBER']).map((value) => ({ value, selected: value === selected }));
const nodesText = (r) => `Written on Node(s) ${r.nodesWritten.join(', ')}.` +
  (r.nodesPending && r.nodesPending.length ? ` Waiting to be copied to Node(s) ${r.nodesPending.join(', ')}.` : '');

router.get('/', async (req, res) => {
  const f = req.query;
  const filters = { account_id: f.account_id, type: f.type, from_date: f.from_date, to_date: f.to_date };
  let rows = [], error = null;
  try { rows = await engine.search({ ...filters, limit: 50 }); } catch (e) { error = e.message; }
  res.render('home', { title: 'Search transactions', columns: COLUMNS, filters, rows, error, typeOptions: typeOptions(filters.type) });
});

router.get('/transactions/new', (req, res) => res.render('insert', { title: 'Add transaction', typeOptions: typeOptions() }));

router.post('/transactions', async (req, res) => {
  let message, ok = false;
  try { const r = await engine.insert(req.body); ok = true; message = `Added transaction ${r.trans_id}. ${nodesText(r)}`; }
  catch (e) { message = `Could not add: ${e.message}`; }
  res.render('insert', { title: 'Add transaction', ok, message, typeOptions: typeOptions(req.body.type) });
});

async function showEdit(res, id, message, ok) {
  let row = null;
  try { row = await engine.getById(id); if (!row && !message) { message = 'Transaction not found.'; ok = false; } }
  catch (e) { message = message || e.message; ok = false; }
  res.render('edit', { title: 'Edit transaction', row, ok, message, typeOptions: typeOptions(row && row.type) });
}
router.get('/transactions/:id', (req, res) => showEdit(res, req.params.id));

router.post('/transactions/:id/update', async (req, res) => {
  const { account_id, type, amount, balance } = req.body; // trans_date is not sent: it cannot change
  try { const r = await engine.update(req.params.id, { account_id, type, amount, balance }); await showEdit(res, req.params.id, `Saved. ${nodesText(r)}`, true); }
  catch (e) { await showEdit(res, req.params.id, `Could not save: ${e.message}`, false); }
});

router.post('/transactions/:id/delete', async (req, res) => {
  try { await engine.remove(req.params.id); res.redirect('/'); }
  catch (e) { await showEdit(res, req.params.id, `Could not delete: ${e.message}`, false); }
});

router.get('/reports/:name', async (req, res) => {
  try {
    const r = await engine.getReport(req.params.name);
    const columns = r.rows.length ? Object.keys(r.rows[0]) : [];
    res.render('report', { title: r.title, sourceNodes: r.sourceNodes.join(', '), columns, tableRows: r.rows.map((x) => columns.map((c) => x[c])) });
  } catch (e) { res.render('report', { title: 'Report', error: e.message }); }
});

router.get('/simulate/concurrency', async (req, res) => {
  const all = Array.isArray(engine.ISOLATION_LEVELS) ? engine.ISOLATION_LEVELS : Object.values(engine.ISOLATION_LEVELS || {});
  const current = await engine.getIsolationLevel();
  res.render('concurrency', { title: 'Concurrency simulation', script: 'concurrency.js',
    levels: all.map((value) => ({ value, selected: value === current })) });
});
router.get('/simulate/failure', (req, res) => res.render('failure', { title: 'Failure and recovery', script: 'failure.js' }));

module.exports = router;
