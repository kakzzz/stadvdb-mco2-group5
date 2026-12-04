const { esc, post, get, NODE, rowTable, checkList } = UI;
const LEVELS = ['READ UNCOMMITTED', 'READ COMMITTED', 'REPEATABLE READ', 'SERIALIZABLE'];
const tid = document.getElementById('tid');
let currentLevel = null;

function showLevel(level) {
  currentLevel = level;
  document.getElementById('level-now').textContent = level;
  document.querySelectorAll('#levels button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.level === level)));
}
async function setLevel(level) {
  const r = await post('/api/isolation', { level });          // -> setIsolationLevel(level)
  document.getElementById('level-msg').textContent = r.ok ? '(applied)' : `(${r.error})`;
  if (r.ok) showLevel(level);
}
document.getElementById('levels').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setLevel(b.dataset.level); });

async function loadRow() {
  const view = document.getElementById('row-view');
  const d = await get(`/api/row/${encodeURIComponent(tid.value)}`);
  if (d.level) showLevel(d.level);
  const nodes = d.nodes;
  view.innerHTML = d.fragment
    ? `<p>Involved nodes: <b>${NODE[1]}</b> and <b>${NODE[d.fragment]}</b>. ${NODE[[2, 3].find((n) => n !== d.fragment)]} does not hold this row.</p>${rowTable(nodes)}`
    : `<p class="error">${esc(nodes[0].error)}</p>${rowTable(nodes)}`;
}
document.getElementById('row-form').addEventListener('submit', (e) => { e.preventDefault(); loadRow(); });

function timeline(log) {
  const max = Math.max(...log.map((l) => l.end), 1);
  const rows = log.map((l) => `<tr>
    <td>${esc(l.label)}</td><td>${esc(NODE[l.node])}</td><td>${l.op}</td>
    <td class="track"><span class="bar ${l.op === 'WRITE' ? 'w' : 'r'}" style="left:${(l.start / max * 100).toFixed(1)}%;width:${Math.max((l.end - l.start) / max * 100, 2).toFixed(1)}%"></span></td>
    <td class="num">${l.start}–${l.end} ms</td>
    <td>${l.ok ? `<b>${esc(l.value)}</b>${l.observed ? `<br><span class="hint ${l.allowed === false ? 'error' : ''}">${esc(l.observed)}</span>` : ''}` : `<span class="error">${esc(l.error)}</span>`}</td></tr>`).join('');
  return `<table class="timeline"><thead><tr><th>Transaction</th><th>Node</th><th>Op</th><th>Timeline</th><th class="num">Start–end</th><th>Amount read / written</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function render(d) {
  const t = d.target;
  return `
    <p class="summary"><b>Case ${d.caseNo} at ${esc(d.level)}.</b> ${esc(d.summary)}</p>
    <p>Target row: <b>#${esc(t.id)}</b> (${esc(t.trans_date)}). Nodes involved: <b>${NODE[1]}</b>, <b>${NODE[t.fragment]}</b>.
       Not involved: ${t.notInvolved.map((n) => NODE[n]).join(', ')}.</p>
    <h4>Before</h4>${rowTable(d.before)}
    <h4>Transactions</h4>${timeline(d.log)}
    <h4>After</h4>${rowTable(d.after, d.before)}
    <h4>Consistency verification</h4>${checkList(d.checks)}
    <p class="${d.consistent && d.checks.every((c) => c.pass !== false) ? 'ok' : 'error'}"><b>${d.consistent && d.checks.every((c) => c.pass !== false) ? 'All checks passed.' : 'One or more checks failed.'}</b></p>`;
}

async function run(caseNo, level) {
  return post('/api/simulate/concurrency', { caseNo, id: tid.value, level });
}

document.querySelectorAll('[data-run]').forEach((btn) => btn.addEventListener('click', async () => {
  const out = document.getElementById(`out-${btn.dataset.run}`);
  btn.disabled = true; out.innerHTML = '<p class="hint">Running…</p>';
  try {
    const d = await run(btn.dataset.run);
    out.innerHTML = d.log ? render(d) : `<p class="error">${esc(d.error)}</p>`;
    loadRowQuiet();
  } finally { btn.disabled = false; }
}));

// run one case at each of the 4 isolation levels and summarise (handy for the report table)
document.querySelectorAll('[data-matrix]').forEach((btn) => btn.addEventListener('click', async () => {
  const c = btn.dataset.matrix, out = document.getElementById(`out-${c}`), keep = currentLevel;
  btn.disabled = true; out.innerHTML = '<p class="hint">Running at all four levels…</p>';
  const rows = [];
  try {
    for (const level of LEVELS) {
      const d = await run(c, level);
      if (!d.log) { out.innerHTML = `<p class="error">${esc(d.error)}</p>`; return; }
      const detail = d.log.map((l) => `${l.label.split(' ')[0]}: ${l.ok ? l.value : l.error}${l.kind === 'dirty' ? ' (dirty)' : ''}`).join(' · ');
      const ok = d.consistent && d.checks.every((k) => k.pass !== false);
      rows.push(`<tr><td>${level}</td><td>${esc(detail)}</td><td class="${ok ? 'ok' : 'error'}">${ok ? 'PASS' : 'FAIL'}</td></tr>`);
    }
    out.innerHTML = `<table><thead><tr><th>Isolation level</th><th>Values seen / written</th><th>Checks</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
  } finally {
    if (keep) await setLevel(keep);
    btn.disabled = false; loadRowQuiet();
  }
}));

function loadRowQuiet() { loadRow().catch(() => {}); }
loadRow();
