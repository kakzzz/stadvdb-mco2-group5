// helpers shared by the two simulation pages
window.UI = (function () {
  const NODE = { 1: 'Node 1 (Central)', 2: 'Node 2 (1993–1996)', 3: 'Node 3 (1997–1998)' };
  const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then((r) => r.json());
  const get = (url) => fetch(url).then((r) => r.json());

  // [{node, ok, row, error}] -> table; changed = optional map node -> previous row, to flag differences
  function rowTable(list, prev) {
    const body = list.map((s) => {
      const old = prev && prev.find((p) => p.node === s.node);
      const changed = old && old.ok && s.ok && JSON.stringify(old.row) !== JSON.stringify(s.row);
      return s.ok
        ? `<tr><td>${esc(NODE[s.node])}</td><td>${esc(s.row.trans_date)}</td><td>${esc(s.row.type)}</td><td class="num ${changed ? 'changed' : ''}">${esc(s.row.amount)}${changed ? ` <span class="was">(was ${esc(old.row.amount)})</span>` : ''}</td></tr>`
        : `<tr class="muted"><td>${esc(NODE[s.node])}</td><td colspan="3">${/down/.test(s.error) ? '<span class="error">' + esc(s.error) + ' (unreachable)</span>' : 'not stored on this node'}</td></tr>`;
    }).join('');
    return `<table><thead><tr><th>Node</th><th>trans_date</th><th>type</th><th class="num">amount</th></tr></thead><tbody>${body}</tbody></table>`;
  }

  function checkList(checks) {
    return '<ul class="checks">' + checks.map((c) => {
      const cls = c.pass === true ? 'pass' : c.pass === false ? 'fail' : 'skip';
      const icon = c.pass === true ? '✔' : c.pass === false ? '✘' : '–';
      return `<li class="${cls}"><span class="ico" aria-hidden="true">${icon}</span><span><b>${esc(c.label)}</b>${c.detail ? `<br><span class="hint">${esc(c.detail)}</span>` : ''}</span><span class="sr">${cls}</span></li>`;
    }).join('') + '</ul>';
  }
  return { NODE, esc, post, get, rowTable, checkList };
})();
