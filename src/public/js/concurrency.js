const out = document.getElementById('out');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const cell = (r) => (r ? `amount ${esc(r.amount)}, balance ${esc(r.balance)}` : '-');
document.querySelectorAll('[data-case]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    out.textContent = 'Running…';
    const res = await fetch('/api/simulate/concurrency', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ caseNo: btn.dataset.case, id: document.getElementById('tid').value, level: document.getElementById('level').value }) });
    const d = await res.json();
    if (d.ok === false) { out.innerHTML = `<p class="error">${esc(d.error)}</p>`; return; }
    const rows = d.log.map((l) => `<tr><td>${esc(l.label)}</td><td>${l.node}</td><td>${esc(l.via)}</td><td>${l.start} ms</td><td>${l.end} ms</td>
      <td>${l.ok ? (l.note ? esc(l.note) : cell(l.row)) : '<span class="error">' + esc(l.error) + '</span>'}</td></tr>`).join('');
    const copies = d.copies ? `<h3>Copy on each node</h3><table><thead><tr><th>Node</th><th>Row</th></tr></thead><tbody>${
      d.copies.map((c) => `<tr><td>${c.node}</td><td>${c.error ? esc(c.error) : cell(c.row)}</td></tr>`).join('')}</tbody></table>`
      : `<p>Final row: ${cell(d.finalRow)}</p>`;
    const iso = d.isolation ? `<p class="${d.isolation.behaviorOk ? 'ok' : 'error'}">Writer was ${d.isolation.blocked ? 'blocked' : 'not blocked'} while the readers stayed open
      (${d.isolation.holdMs} ms). Readers saw ${esc(d.isolation.firstReads.join(', '))} then ${esc(d.isolation.secondReads.join(', '))}.
      Expected: ${esc(d.isolation.expectation)}. ${d.isolation.behaviorOk ? 'Matches.' : 'Does not match.'}</p>` : '';
    out.innerHTML = `<p>Case ${d.caseNo} at <b>${esc(d.level)}</b>. Before: ${cell(d.before)}.</p>
      <table><thead><tr><th>Transaction</th><th>Node</th><th>Ran in</th><th>Start</th><th>End</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table>
      ${iso}${copies}<p class="${d.consistent ? 'ok' : 'error'}">${d.consistent ? 'All copies agree.' : 'Copies disagree.'}</p>`;
  });
});
