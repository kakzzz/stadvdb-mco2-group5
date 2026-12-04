const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
  .then(async (r) => ({ status: r.status, ...(await r.json()) }));
const LEVELS = ['READ UNCOMMITTED', 'READ COMMITTED', 'REPEATABLE READ', 'SERIALIZABLE'];
const NAMES = { 1: 'Node 1 (Central)', 2: 'Node 2 (1993–1996)', 3: 'Node 3 (1997–1998)' };

// ---- isolation level selector ----
function showLevel(level) {
  $('cur-level').textContent = level;
  document.querySelectorAll('#levels button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.level === level)));
}
async function setLevel(level) { const r = await post('/api/isolation', { level }); if (r.ok) showLevel(level); return r; }
$('levels').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setLevel(b.dataset.level); });
fetch('/api/status').then((r) => r.json()).then((d) => showLevel(d.level));

// ---- row display (before / after) ----
const rowText = (r) => `amount <b>${esc(r.amount)}</b> · account ${esc(r.account_id)} · ${esc(r.trans_date)} · ${esc(r.type)}`;
function copiesTable(cps) {
  return `<table><thead><tr><th>Node</th><th>Row on this node</th></tr></thead><tbody>${cps.map((c) => `<tr><td>${NAMES[c.node]}</td><td>${
    !c.holds ? '<span class="hint">not in this fragment</span>' : c.ok ? rowText(c.row) : `<span class="error">${esc(c.error)}</span>`}</td></tr>`).join('')}</tbody></table>`;
}
$('load').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await fetch(`/api/row/${encodeURIComponent($('tid').value)}`).then((x) => x.json());
  $('row-view').innerHTML = r.ok ? `<p>Transaction ${r.id} belongs to <b>Node ${r.home}</b> and is also stored on Node 1.</p>${copiesTable(r.copies)}` : `<p class="error">${esc(r.error)}</p>`;
});

// ---- result rendering ----
const mark = (p) => (p === true ? '<span class="ok">PASS</span>' : p === false ? '<span class="error">FAIL</span>' : '<span class="hint">SKIPPED</span>');
function render(d) {
  const log = d.log.map((l) => `<tr><td>${esc(l.label)}</td><td>Node ${l.node}</td><td>${l.start} ms</td><td>${l.end} ms</td>
    <td>${l.ok ? (l.sees ? `read ${esc(l.data.amount)} (${l.sees})` : l.label.includes('write') ? `wrote ${esc(l.data.amount)}` : `read ${esc(l.data.amount)}`) : `<span class="error">${esc(l.error)}</span>`}</td></tr>`).join('');
  const checks = d.checks.map((c) => `<tr><td>${mark(c.pass)}</td><td>${esc(c.name)}</td><td>${esc(c.detail)}</td></tr>`).join('');
  return `
    <h2>Case ${d.caseNo} result · ${esc(d.level)} · transaction ${d.id}</h2>
    <p>${esc(d.plan)}</p>
    <h3>Before</h3>${copiesTable(d.before)}
    <h3>Concurrent transactions <span class="hint">(total ${d.elapsed} ms)</span></h3>
    <table><thead><tr><th>Transaction</th><th>Ran on</th><th>Start</th><th>End</th><th>Result</th></tr></thead><tbody>${log}</tbody></table>
    <h3>After</h3>${copiesTable(d.after)}
    <h3>Consistency verification</h3>
    <table><thead><tr><th></th><th>Check</th><th>Detail</th></tr></thead><tbody>${checks}</tbody></table>
    <p class="verdict ${d.consistent ? 'ok' : 'error'}">${d.consistent ? 'Database is consistent after this case.' : 'Inconsistency detected. See the failed check.'}</p>`;
}

// ---- run buttons ----
const run = (caseNo, level) => post('/api/simulate/concurrency', { caseNo, id: $('tid').value, level });
document.querySelectorAll('[data-case]').forEach((btn) => btn.addEventListener('click', async () => {
  const caseNo = btn.dataset.case;
  document.querySelectorAll('[data-case]').forEach((b) => (b.disabled = true));
  $('out').innerHTML = '<p>Running…</p>'; $('compare').innerHTML = '';
  try {
    if (btn.dataset.all) {                       // same case at every isolation level
      const original = $('cur-level').textContent, rows = [];
      for (const level of LEVELS) {
        const d = await run(caseNo, level);
        if (d.error) { $('out').innerHTML = `<p class="error">${esc(d.error)}</p>`; break; }
        rows.push(`<tr><td>${level}</td><td>${d.elapsed} ms</td><td>${d.log.filter((l) => l.ok).length}/${d.log.length}</td><td>${mark(d.consistent)}</td></tr>`);
        $('out').innerHTML = render(d);
      }
      await setLevel(original);
      if (rows.length) $('compare').innerHTML = `<h2>Case ${caseNo} across isolation levels</h2>
        <table><thead><tr><th>Level</th><th>Time to finish</th><th>Transactions OK</th><th>Consistent</th></tr></thead><tbody>${rows.join('')}</tbody></table>
        <p class="hint">Cases 2 and 3 change the row, so each level starts from the previous level's result. The last level run is shown in full above.</p>`;
    } else {
      const d = await run(caseNo);
      $('out').innerHTML = d.error ? `<p class="error">${esc(d.error)}</p>` : render(d);
      if (!d.error) showLevel(d.level);
    }
  } finally { document.querySelectorAll('[data-case]').forEach((b) => (b.disabled = false)); }
}));
