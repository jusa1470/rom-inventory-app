import { API } from '../api.js';
import { errorMessage, esc } from '../util.js';
import { Toast } from './toast.js';

const T = { changed: 'Changed in Shopify (queued)', deleted: 'Deleted in Shopify (queued)',
  shopify_dup: 'Possible duplicate', webami_dup: 'WebAMI same item, new UPC',
  webami_ids: 'WebAMI IDs match several products', order: 'WebAMI order changed',
  price_manual: 'Manual price UPC' };
const ACT = { shopify_dup: [['review', 'Review'], ['dismiss', 'Different']],
  webami_dup: [['merge', 'Same'], ['dismiss', 'Different']],
  webami_ids: [['merge', 'Merge'], ['dismiss', 'Keep separate']],
  price_manual: [['reset', 'Recheck'], ['dismiss', 'Keep manual']] };

export async function openFlags(openDup) {
  let items;
  try { ({ items } = await API.get('/api/conflicts')); } catch (e) { return Toast.error(errorMessage(e)); }
  const d = document.createElement('dialog');
  d.className = 'dialog';
  d.style.width = '96vw';
  d.innerHTML = `<div class="modal-fit"><table class="variants-table"><tbody>${items.map((f, i) => `<tr>
    <td>${esc(T[f.kind] || f.kind)}</td><td>${esc(f.detail)}</td>
    <td>${(ACT[f.kind] || [['dismiss', 'Dismiss']]).map(([a, l]) =>
      `<button class="btn btn-ghost btn-sm" data-i="${i}" data-a="${a}">${l}</button>`).join('')}</td></tr>`).join('')
      || '<tr><td class="empty-cell">None</td></tr>'}</tbody></table></div>
    <div class="dialog-actions"><button class="btn btn-ghost" id="fl-close">Close</button></div>`;
  d.addEventListener('keydown', e => e.stopPropagation());
  d.addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'fl-close') return d.close();
    const f = items[+b.dataset.i], a = b.dataset.a;
    if (a === 'review') { d.close(); return openDup(f).catch(err => Toast.error(errorMessage(err))); }
    try {
      await API.post('/api/conflicts/resolve', { kind: f.kind, ref: f.ref, choice: a });
      b.closest('tr').remove();
    } catch (err) { Toast.error(errorMessage(err)); }
  });
  d.addEventListener('close', () => d.remove());
  document.body.appendChild(d);
  d.showModal();
}