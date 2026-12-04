const router = require('express').Router();
const db = require('../services');

// 5 of the 10 trans columns are used (spec: ~5). Others: operation, balance, k_symbol, bank, account.
const COLUMNS = ['trans_id', 'account_id', 'trans_date', 'type', 'amount'];
// raw values in trans.type (MCO1 paper, Table 3). VYBER is an untranslated Czech cash withdrawal.
const TYPES = ['Credit', 'Debit (Withdrawal)', 'VYBER'];
const REPORTS = [
  { name: 'net-cash-flow', title: 'Net cash flow by year' },
  { name: 'top-accounts', title: 'Top accounts by net cash flow' },
  { name: 'transaction-mix', title: 'Transaction mix' }
];

router.use((req, res, next) => {
  res.locals.reports = REPORTS; res.locals.types = TYPES;
  res.locals.path = req.path;           // lets the nav highlight the current page
  next();
});

router.get('/', async (req, res) => {
  const q = req.query;
  const filters = {};
  ['trans_id', 'account_id', 'type', 'date_from', 'date_to', 'year_from', 'year_to']
    .forEach((k) => { if (q[k] !== undefined && String(q[k]).trim() !== '') filters[k] = String(q[k]).trim(); });
  const node = [1, 2, 3].includes(Number(q.node)) ? Number(q.node) : undefined;   // optional: inspect one node's fragment
  const result = await db.search(filters, node ? { node } : undefined);
  // which fragment a row belongs to (Pair A's rule: <=1996 -> Node 2, >=1997 -> Node 3)
  const rows = (result.ok ? result.data : []).map((r) => ({ ...r, frag: Number(String(r.trans_date).slice(0, 4)) <= 1996 ? 2 : 3 }));
  const total = result.total === undefined ? rows.length : result.total;
  res.render('search', {
    title: 'Search transactions', columns: COLUMNS, filters, result, rows,
    viewNode: node, total, capped: total > rows.length,
    filtered: Object.keys(filters).length > 0,
    deleted: q.deleted
  });
});

router.get('/transactions/new', (req, res) => res.render('insert', { title: 'Add transaction' }));

router.post('/transactions', async (req, res) => {
  const result = await db.insert(req.body);
  res.render('insert', { title: 'Add transaction', result, message: result.ok ? `Added transaction ${result.data.trans_id}.` : `Could not add: ${result.error}` });
});

router.get('/transactions/:id', async (req, res) => {
  const result = await db.getById(req.params.id);
  res.render('edit', { title: 'Edit transaction', result, row: result.data, message: result.ok ? null : result.error });
});

router.post('/transactions/:id/update', async (req, res) => {
  const result = await db.update(req.params.id, req.body);
  const fresh = await db.getById(req.params.id);
  res.render('edit', { title: 'Edit transaction', result, row: fresh.ok ? fresh.data : null,
    message: result.ok ? 'Saved.' : `Could not save: ${result.error}` });
});

router.post('/transactions/:id/delete', async (req, res) => {
  const result = await db.remove(req.params.id);
  if (result.ok) return res.redirect('/?deleted=' + encodeURIComponent(req.params.id));
  const fresh = await db.getById(req.params.id);   // keep the form on screen so the user can retry
  res.render('edit', { title: 'Edit transaction', result, row: fresh.ok ? fresh.data : null, message: `Could not delete: ${result.error}` });
});

router.get('/reports/:name', async (req, res) => {
  const result = await db.getReport(req.params.name);
  const meta = REPORTS.find((r) => r.name === req.params.name);
  const report = result.ok ? result.data : null;
  if (report) {                                   // one-line text summary + thousands separators
    const fmt = (v) => (typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : v);
    report.display = report.rows.map((r) => r.map(fmt));
    report.summary = summarize(req.params.name, report);
  }
  res.render('report', { title: meta ? meta.title : 'Report', result, report, source: result.node });
});

router.get('/simulate/concurrency', (req, res) => res.render('concurrency', { title: 'Concurrency simulation', script: 'concurrency.js' }));
router.get('/simulate/failure', (req, res) => res.render('failure', { title: 'Failure and recovery', script: 'failure.js' }));

function summarize(name, rep) {
  const n = (v) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const rows = rep.rows;
  if (!rows.length) return 'No data.';
  if (name === 'net-cash-flow') {
    const best = rows.reduce((a, b) => (b[4] > a[4] ? b : a));
    const total = rows.reduce((a, r) => a + r[4], 0);
    return `${rows.length} years, total net cash flow ${n(total)}. Highest year: ${best[0]} (${n(best[4])}).`;
  }
  if (name === 'top-accounts') return `Top ${rows.length} accounts. #1 is account ${rows[0][1]} with net cash flow ${n(rows[0][3])}.`;
  if (name === 'transaction-mix') {
    const all = rows.reduce((a, r) => a + r[1], 0);
    return rows.map((r) => `${r[0]}: ${n(r[1])} txns (${(r[1] / all * 100).toFixed(1)}%)`).join(' · ');
  }
  return '';
}

module.exports = router;
