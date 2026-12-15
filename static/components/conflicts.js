import { API } from '../api.js';
import { esc } from '../util.js';
import { Dialog } from './dialog.js';

const L = { skip: 'Skip', mine: 'Use mine', shopify: 'Keep Shopify', edit: 'Edit', merge: 'Merge', drop: 'Drop', 
  add: 'Add to current', create: 'Create separate', auto: 'Re-match' };
const opts = a => a.map(o => `<option value="${o}">${L[o]}</option>`).join('');

export function resolveConflicts(list, changes = []) {
  return new Promise(done => {
    const d = document.createElement('dialog');
    d.className = 'dialog';
    d.style.width = '96vw';
    d.innerHTML = `<form method="dialog">
      <select class="input" data-all><option value="">Apply to all…</option>${opts([...new Set(list.flatMap(c => c.options))])}</select>
      <div class="modal-fit"><table><tbody>${list.map((c, i) => `<tr data-i="${i}">
        <td>${esc(c.label)}</td><td>Was: ${esc(c.old)}</td><td>Shopify: ${esc(c.now)}</td><td>Mine: ${esc(c.mine)}</td>
        <td><select class="input">${opts(c.options)}</select><input class="input" value="${esc(c.mine)}" hidden></td></tr>`).join('')}</tbody></table>${changes.length ? `<p class="muted">Also changed in Shopify (info only)</p>${changes.map(c => `<div class="muted">${esc(c.label)}: ${esc(c.old)} → ${esc(c.now)}</div>`).join('')}` : ''}</div>
      <div class="dialog-actions"><button class="btn btn-primary" value="ok">Apply</button><button class="btn btn-ghost" value="">Cancel</button></div></form>`;
    const rows = [...d.querySelectorAll('tr[data-i]')];
    const sync = r => { r.querySelector('input').hidden = r.querySelector('select').value !== 'edit'; };
    d.addEventListener('keydown', e => e.stopPropagation());
    d.addEventListener('change', e => {
      if (e.target.matches('[data-all]')) {
        rows.forEach(r => {
          if (list[r.dataset.i].options.includes(e.target.value)) r.querySelector('select').value = e.target.value;
          sync(r);
        });
      } else if (e.target.closest('tr')) sync(e.target.closest('tr'));
    });
    d.addEventListener('close', () => {
      const out = d.returnValue === 'ok' ? Object.fromEntries(rows.map(r => {
        const c = list[r.dataset.i];
        return [c.id, { choice: r.querySelector('select').value, value: r.querySelector('input').value, now: c.now }];
      })) : null;
      d.remove();
      done(out);
    });
    document.body.appendChild(d);
    d.showModal();
  });
}

export async function withConflicts(send) {
  let res = {};
  const changes = [];
  for (;;) {
    const r = await send(res);
    changes.push(...(r.changes || []));
    if (!r.conflicts?.length) {
      if (changes.length) await resolveConflicts([], changes);
      return r;
    }
    const picked = await resolveConflicts(r.conflicts, changes.splice(0));
    if (!picked) return null;
    res = { ...res, ...picked };
  }
}

export async function delChecked(url, seen) {
  let r = await API.delete(`${url}?seen=${encodeURIComponent(seen || '')}`);
  if (r.changed && await Dialog.confirm('Changed in Shopify. Delete anyway?', { danger: true }))
    r = await API.delete(`${url}?seen=${encodeURIComponent(r.changed)}`);
  return r.changed ? null : r;
}