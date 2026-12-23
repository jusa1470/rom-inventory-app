import { Fmt, esc, truncCell } from '../util.js';

const COLS = [['title', 'Title'], ['artist', 'Artist'], ['format', 'Format'], ['upc', 'UPC'], ['', 'SKU'],
  ['qty', 'Qty', 1], ['received', 'Recvd', 1], ['left', 'Receive', 1], ['', 'Queued', 1],
  ['price', 'Price', 1], ['', 'Total', 1]];
const ONLY = [['', 'All items'], ['outstanding', 'Outstanding'], ['new', 'New products'],
  ['received', 'Fully received']];

const field = (label, html) => `<div><div class="input-label">${label}</div>${html}</div>`;

const head = item => COLS.map(([k, l, n]) =>
  `<th class="${n ? 'num ' : ''}${k ? 'sortable' : ''}" data-sort="${k}">${l}${
    item.sort === k ? (item.dir === 'asc' ? ' ▲' : ' ▼') : ''}</th>`).join('') + '<th></th>';

function itemRow(i, d) {
  const left = Math.max(0, i.quantity - i.received - i.queued);
  return `
    <tr>
      <td>${truncCell(i.title)}${i.variant_id ? '' : ' <span class="badge badge-used">No UPC match</span>'}</td>
      <td>${truncCell(i.artist)}</td>
      <td>${esc(i.format || '—')}</td>
      <td class="mono">${esc(Fmt.upc(i.upc))}</td>
      <td class="mono">${esc(i.sku || '—')}</td>
      <td class="num">${i.quantity}</td>
      <td class="num">${i.received}</td>
      <td class="num"><div class="flex-row" style="justify-content:flex-end">
        <input class="input input-sm" type="number" min="0" max="${left}" style="width:70px;text-align:right" data-recv="${esc(i.upc)}" data-left="${left}" value="${esc(d[i.upc] ?? '')}">
        <button class="btn btn-primary btn-sm" data-add="${esc(i.upc)}" ${left ? '' : 'disabled'}>Add</button></div></td>
      <td class="num">${i.queued || '—'}</td>
      <td class="num">${Fmt.price(i.price)}</td>
      <td class="num">${Fmt.price((i.quantity || 0) * (i.price || 0))}</td>
      <td>${i.product_id ? `<button class="btn btn-ghost btn-sm" data-pid="${i.product_id}">Product</button>` : ''}</td>
    </tr>`;
}

export function orderView(o, item, d) {
  const total = o.items.reduce((n, i) => n + (i.quantity || 0) * (i.price || 0), 0);
  return `
    <div class="page">
      <div class="page-title">Order ${esc(o.number)}</div>
      <button class="btn btn-ghost btn-sm" id="o-back" style="margin-bottom:16px">‹ Back to orders</button>
      <div class="card"><div class="detail-grid">
        ${field('Order #', `<div class="mono">${esc(o.number)}</div>`)}
        ${field('Name', `<div>${esc(o.name || '—')}</div>`)}
        ${field('Submitted', `<div>${Fmt.datetime(o.submitted_at)}</div>`)}
        ${field('SKUs', `<div>${o.sku_count}</div>`)}
        ${field('Total', `<div>${Fmt.price(total)}</div>`)}
      </div></div>
      <div class="section-label">Items (${o.items.length})</div>
      <div class="search-row" style="align-items:center">
        <input class="input" id="i-q" placeholder="Filter items…" style="max-width:220px" value="${esc(item.q)}">
        <select class="input" id="i-only" style="max-width:150px">
          ${ONLY.map(([v, l]) => `<option value="${v}" ${item.only === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <button class="btn btn-ghost btn-sm" id="o-all">Fill remaining</button>
        <button class="btn btn-ghost btn-sm" id="o-clear">Clear inputs</button>
        <button class="btn btn-primary btn-sm" id="o-addall">Add all entered</button>
        <button class="btn btn-ghost btn-sm" id="o-queue2">Review queue</button>
        <button class="btn btn-ghost btn-sm" id="o-hist">Receipts</button>
      </div>
      <div class="table-wrap"><table class="variants-table">
        <thead><tr>${head(item)}</tr></thead>
        <tbody>${o.items.map(i => itemRow(i, d)).join('')}</tbody>
      </table></div>
    </div>`;
}