// Node badge: shows UP/DOWN for THIS node and how many missed writes are waiting to be replayed.
(function () {
  const badge = document.getElementById('node-badge');
  if (!badge) return;
  const me = Number(badge.dataset.node);
  async function tick() {
    try {
      const d = await (await fetch('/api/status')).json();
      const up = d.status[me] === 'up';
      badge.classList.toggle('is-up', up);
      badge.classList.toggle('is-down', !up);
      document.getElementById('badge-state').textContent = up ? 'UP' : 'DOWN';
      const waiting = d.pending.filter((p) => Number(p.target) === me).length;   // changes this node still has to receive
      const total = d.pending.length;
      const el = document.getElementById('badge-pending');
      el.hidden = total === 0;
      el.textContent = waiting ? `${waiting} to replay here (${total} total)` : `${total} pending`;
      badge.title = `Node ${me} is ${up ? 'UP' : 'DOWN'} · isolation ${d.level} · ${total} change(s) in replay log`;
    } catch (e) {
      document.getElementById('badge-state').textContent = 'unreachable';
      badge.classList.remove('is-up'); badge.classList.add('is-down');
    }
  }
  tick(); setInterval(tick, 3000);
})();
