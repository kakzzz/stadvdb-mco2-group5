const { esc, post, get, NODE, rowTable, checkList } = UI;
const $ = (id) => document.getElementById(id);

async function refresh() {
  const d = await get('/api/status');
  $('nodes').innerHTML = [1, 2, 3].map((n) => `
    <div class="node-card ${d.status[n]}">
      <strong>${NODE[n]}</strong><span>${d.status[n] === 'up' ? '● UP' : '○ DOWN'}</span>
      ${d.status[n] === 'up'
        ? `<button data-act="fail" data-n="${n}" class="danger">Crash Node ${n}</button>`
        : `<button data-act="recover" data-n="${n}">Recover Node ${n}</button>`}
    </div>`).join('');
  $('status-json').textContent = JSON.stringify(d.status, null, 2);
  $('pending-count').textContent = d.pending.length;
  $('pending').innerHTML = d.pending.length
    ? d.pending.map((p) => `<tr><td>${esc(NODE[p.target])}</td><td>${p.origin ? 'Node ' + esc(p.origin) : ''}</td><td>${esc(p.op)}</td><td>${esc(p.id)}</td><td><code>${esc(JSON.stringify(p.changes || {}))}</code></td><td>${esc(new Date(p.at).toLocaleTimeString())}</td></tr>`).join('')
    : '<tr><td colspan="6">Nothing waiting. Run Case 1 or Case 3 to create entries.</td></tr>';
}

$('nodes').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  await post(`/api/node/${b.dataset.n}/${b.dataset.act}`);     // failNode(n) / recoverNode(n)
  refresh();
});
$('recover-all').addEventListener('click', async () => {
  const d = await get('/api/status');
  for (const n of [1, 2, 3]) if (d.status[n] === 'down') await post(`/api/node/${n}/recover`);
  refresh();
});

$('write').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await post('/api/write', { node: $('wnode').value, id: $('wid').value, amount: $('wamt').value });
  $('wresult').textContent = r.ok ? `Wrote on Node ${r.node}. Amount is now ${r.data.amount}.` : `Write failed: ${r.error}`;
  refresh();
});

function render(d) {
  const steps = d.steps.map((s) => `<li class="${s.ok ? 'pass' : 'fail'}"><span class="ico" aria-hidden="true">${s.ok ? '✔' : '✘'}</span><span><code>${esc(s.label)}</code><br><span class="hint">${esc(s.detail)}</span></span></li>`).join('');
  const pend = (st) => st.pending.length ? `${st.pending.length} queued (${st.pending.map((p) => `→Node ${p.target}`).join(', ')})` : 'empty';
  return `
    <p class="summary"><b>${esc(d.title)}.</b> ${esc(d.summary)}</p>
    <h4>What happened</h4><ul class="checks">${steps}</ul>
    <div class="two-col">
      <div><h4>Row #${esc($('sid').value)} before</h4>${rowTable(d.before.rows)}<p class="hint">Status: ${[1, 2, 3].map((n) => `N${n} ${d.before.status[n]}`).join(' · ')}<br>Pending log: ${esc(pend(d.before))}</p></div>
      <div><h4>After</h4>${rowTable(d.after.rows, d.before.rows)}<p class="hint">Status: ${[1, 2, 3].map((n) => `N${n} ${d.after.status[n]}`).join(' · ')}<br>Pending log: ${esc(pend(d.after))}</p></div>
    </div>
    <h4>Verification</h4>${checkList(d.checks)}
    <p class="${d.ok ? 'ok' : 'error'}"><b>${d.ok ? 'All checks passed.' : 'One or more checks failed.'}</b></p>`;
}

document.querySelectorAll('[data-run]').forEach((btn) => btn.addEventListener('click', async () => {
  const out = $(`out-${btn.dataset.run}`);
  btn.disabled = true; out.innerHTML = '<p class="hint">Running…</p>';
  try {
    const d = await post('/api/simulate/failure', { caseNo: btn.dataset.run, id: $('sid').value, amount: $('samt').value });
    out.innerHTML = d.checks ? render(d) : `<p class="error">${esc(d.error)}</p>`;
  } finally { btn.disabled = false; refresh(); }
}));

refresh(); setInterval(refresh, 2000);
