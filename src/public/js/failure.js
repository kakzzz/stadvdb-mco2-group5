const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then((r) => r.json());
const $ = (id) => document.getElementById(id);

async function refresh() {
  const d = await (await fetch('/api/status')).json();
  if (d.ok === false) { $('nodes').innerHTML = `<p class="error">${esc(d.error)}</p>`; return; }
  $('copysec').hidden = !d.canInspect;
  $('nodes').innerHTML = [1, 2, 3].map((n) => `
    <div class="node-card ${d.status[n]}"><strong>Node ${n}</strong><span>${d.status[n]}</span>
      ${d.status[n] === 'up' ? `<button data-act="fail" data-n="${n}" class="danger">Crash Node ${n}</button>`
                             : `<button data-act="recover" data-n="${n}">Recover Node ${n}</button>`}</div>`).join('');
  $('pending').innerHTML = d.pending.length
    ? d.pending.map((p) => `<tr><td>${p.log_id}</td><td>${p.stored_on}</td><td>${p.target_node}</td><td>${esc(p.operation)}</td><td>${p.trans_id}</td><td>${esc(p.created_at)}</td></tr>`).join('')
    : '<tr><td colspan="6">Nothing waiting. Crash a node and update a row to create entries.</td></tr>';
}
$('nodes').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const r = await post(`/api/node/${b.dataset.n}/${b.dataset.act}`);
  $('actionresult').className = r.ok === false ? 'error' : 'ok';
  $('actionresult').textContent = r.ok === false ? r.error : (b.dataset.act === 'recover' ? `Node ${b.dataset.n} recovered. Replayed ${r.replayed} change(s), ${r.pendingRemaining} still pending.` : `Node ${b.dataset.n} is now down.`);
  refresh();
});
$('write').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await post('/api/update', { id: $('wid').value, amount: $('wamt').value });
  $('wresult').className = r.ok === false ? 'error' : 'ok';
  $('wresult').textContent = r.ok === false ? `Update failed: ${r.error}`
    : `Written on Node(s) ${r.nodesWritten.join(', ')}.` + (r.nodesPending.length ? ` Waiting for Node(s) ${r.nodesPending.join(', ')}.` : '');
  refresh();
});
$('copyform').addEventListener('submit', async (e) => {
  e.preventDefault();
  const d = await (await fetch(`/api/copies/${$('cid').value}`)).json();
  $('copies').innerHTML = d.ok === false ? `<p class="error">${esc(d.error)}</p>` :
    `<table><thead><tr><th>Node</th><th>amount</th><th>balance</th></tr></thead><tbody>${d.copies.map((c) =>
      `<tr><td>${c.node}</td><td>${c.error ? esc(c.error) : c.row ? esc(c.row.amount) : 'not stored here'}</td><td>${c.row ? esc(c.row.balance) : ''}</td></tr>`).join('')}</tbody></table>`;
});
refresh();
