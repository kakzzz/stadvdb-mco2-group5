const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
  .then(async (r) => ({ status: r.status, ...(await r.json()) }));
const NAMES = { 1: 'Node 1 (Central)', 2: 'Node 2 (1993–1996)', 3: 'Node 3 (1997–1998)' };
const mark = (p) => (p === true ? '<span class="ok">PASS</span>' : p === false ? '<span class="error">FAIL</span>' : '<span class="hint">SKIPPED</span>');
let busy = false;

const rowText = (r) => `amount <b>${esc(r.amount)}</b> · account ${esc(r.account_id)} · ${esc(r.trans_date)} · ${esc(r.type)}`;
function copiesTable(cps) {
  return `<table><thead><tr><th>Node</th><th>Row on this node</th></tr></thead><tbody>${cps.map((c) => `<tr><td>${NAMES[c.node]}</td><td>${
    !c.holds ? '<span class="hint">not in this fragment</span>' : c.ok ? rowText(c.row) : `<span class="error">${esc(c.error)}</span>`}</td></tr>`).join('')}</tbody></table>`;
}

// live view of the test row on each node (shows which nodes still answer while others are down)
async function loadRow() {
  const r = await fetch(`/api/row/${encodeURIComponent($('tid').value)}`).then((x) => x.json());
  if (!r.ok) { $('row-view').innerHTML = `<p class="error">${esc(r.error)}</p>`; return; }
  $('home-note').textContent = `Transaction ${r.id} belongs to Node ${r.home}.`;
  document.querySelectorAll('.home').forEach((e) => (e.textContent = `Node ${r.home}`));
  $('row-view').innerHTML = copiesTable(r.copies);
}

// live view of getNodeStatus() and getPendingLog()
async function refresh() {
  const d = await (await fetch('/api/status')).json();
  $('level-note').textContent = `· isolation ${d.level}`;
  $('nodes').innerHTML = [1, 2, 3].map((n) => {
    const waiting = d.pending.filter((p) => Number(p.target) === n).length;
    const up = d.status[n] === 'up';
    return `<div class="node-card ${d.status[n]}">
      <strong>${NAMES[n]}</strong>
      <span class="${up ? 'ok' : 'error'}">${up ? '● UP' : '● DOWN'}</span>
      <span class="hint">${waiting} change(s) waiting to be replayed here</span>
      ${up ? `<button data-act="fail" data-n="${n}" class="danger">Crash Node ${n}</button>`
           : `<button data-act="recover" data-n="${n}">Recover Node ${n}</button>`}
    </div>`;
  }).join('');
  $('pending').innerHTML = d.pending.length
    ? d.pending.map((p) => `<tr><td>Node ${esc(p.target)}</td><td>${esc(p.op)}</td><td>${esc(p.id)}</td><td>${esc(JSON.stringify(p.changes))}</td><td>${esc(p.at)}</td></tr>`).join('')
    : '<tr><td colspan="5">Nothing waiting. Run Case 1 or Case 3 to create entries.</td></tr>';
}
const refreshAll = () => Promise.all([refresh(), loadRow()]);

$('load').addEventListener('submit', (e) => { e.preventDefault(); loadRow(); });

$('nodes').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  b.disabled = true;
  const r = await post(`/api/node/${b.dataset.n}/${b.dataset.act}`);
  if (b.dataset.act === 'recover' && r.data) $('out').innerHTML = `<p class="ok">Node ${b.dataset.n} recovered, replayed ${r.data.replayed} change(s).</p>`;
  refreshAll();
});
$('reset').addEventListener('click', async () => {
  const r = await post('/api/reset');
  $('out').innerHTML = `<p class="ok">All nodes are up. Replayed ${r.recovered.reduce((a, x) => a + x.replayed, 0)} change(s).</p>`;
  refreshAll();
});

function render(d) {
  const steps = d.steps.map((s) => `<li class="${s.ok ? '' : 'error'}">${esc(s.text)}</li>`).join('');
  const checks = d.checks.map((c) => `<tr><td>${mark(c.pass)}</td><td>${esc(c.name)}</td><td>${esc(c.detail)}</td></tr>`).join('');
  return `<h2>Case ${d.caseNo} result · transaction ${d.id} (Node ${d.home})</h2>
    <p><b>Expected:</b> ${esc(d.expected)}</p>
    <h3>What the system did</h3><ol>${steps}</ol>
    <h3>Row on each node now</h3>${copiesTable(d.copies)}
    <h3>Verification</h3><table><thead><tr><th></th><th>Check</th><th>Detail</th></tr></thead><tbody>${checks}</tbody></table>
    <p class="verdict ${d.consistent ? 'ok' : 'error'}">${d.consistent ? 'Behaved as expected.' : 'A check failed. See above.'} Pending log: ${d.pendBefore} → ${d.pendAfter}.</p>`;
}
document.querySelectorAll('[data-case]').forEach((btn) => btn.addEventListener('click', async () => {
  if (busy) return; busy = true;
  document.querySelectorAll('[data-case]').forEach((b) => (b.disabled = true));
  $('out').innerHTML = '<p>Running…</p>';
  const c = Number(btn.dataset.case), base = Number($('amt').value);
  const d = await post('/api/failure/case', { caseNo: c, id: $('tid').value, amount: c === 3 ? base + 1 : base });
  $('out').innerHTML = d.error ? `<p class="error">${esc(d.error)}</p>` : render(d);
  busy = false;
  document.querySelectorAll('[data-case]').forEach((b) => (b.disabled = false));
  refreshAll();
}));

$('write').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await post('/api/write', { node: $('wnode').value, id: $('tid').value, amount: $('amt').value });
  $('wresult').textContent = r.ok ? `Wrote ${$('amt').value} on Node ${r.node}.` : `Write failed: ${r.error}`;
  refreshAll();
});

refreshAll();
setInterval(() => { if (!busy) refreshAll(); }, 3000);
