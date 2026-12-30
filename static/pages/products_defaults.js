import { API } from '../api.js';
import { Modal } from '../components/modal.js';
import { pushEach, pushToast } from '../components/push.js';
import { Toast } from '../components/toast.js';
import { esc, sellPrice, thumb, variantTitle } from '../util.js';
import { toLb } from './products_utils.js';

/** @typedef {import("./products_types.js").ProductPageMethods} ProductPageMethods */

const COLS = ['title', 'vendor', 'edition', 'color', 'attributes', 'upc', 'cost', 'price', 'weight', 'tags', 'variant_tags'];
const pos = x => (parseFloat(x) > 0 ? String(x) : '');

function fill(r) {
  const { p } = r, old = p.variants[0], c = r.items[r.i], s = c?.suggested || {};
  const cost = pos(old.cost) || pos(c?.price);
  r.f = {
    title: s.title || p.title, vendor: c?.canon_artist || p.vendor,
    edition: s.edition || 'Standard', color: s.color || '', attributes: s.attributes || '',
    upc: c?.upc || old.upc || p.upc || '', cost,
    price: pos(old.price) || (cost ? sellPrice(cost) : ''),
    weight: toLb(c?.weight, c?.weight_unit) || toLb(old.weight, old.weight_unit) || '',
    tags: c?.defaults?.tags || [p.tags, 'New', p.type || p.product_type].filter(Boolean).join(','),
    variant_tags: [...new Set(`${old.variant_tags || ''},${s.variant_tags || ''}`.split(',').map(x => x.trim()).filter(Boolean))].join(', '),
  };
}

const used = (r, c) => (c.used_by || []).some(u => u.product_id !== r.p.product_id);

function payload({ p, items, i, f }) {
  const old = p.variants[0], c = items[i] || {}, d = c.defaults || {};
  const product = { upc: '', release_date: '' };
  if (f.title !== p.title) product.title = f.title;
  if (f.vendor !== p.vendor) product.vendor = f.vendor;
  if (!p.type && d.type) product.type = d.type;
  if (!p.product_type && d.product_type) product.product_type = d.product_type;
  if (!p.category_name && d.category) product.category = d.category;
  const list = x => [...new Set(x.split(',').map(t => t.trim()).filter(Boolean))];
  product.tags = list(f.tags);
  if (!p.genres && c.genres) product.genres = list(c.genres);
  const media = old.media_id || p.images?.[0]?.media_id;
  const v = {
    title: variantTitle(f.edition, f.color, f.attributes),
    upc: f.upc, cost: f.cost, price: f.price, barcode: old.barcode,
    weight: f.weight ? parseFloat(f.weight) : null,
    inventory_quantity: old.inventory_quantity ?? 0,
    description: c.description, release_date: c.release_date || p.release_date,
    tracklist: c.tracklist, variant_tags: f.variant_tags,
    ...(media ? { media_id: media } : { image_url: c.image_url }),
  };
  const variants = [Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x != null))];
  return { product, variants, base: p };
}

export class DefaultReview {
  /** @this {ProductPageMethods} */
  async _openDefaults(page = 1) {
    let data;
    try { data = await API.get(`/api/products?default_variant=true&per_page=25&page=${page}`); }
    catch (e) { return Toast.error(e.message); }
    const rows = data.items.map(p => ({ p, items: [], i: 0, on: false }));
    rows.forEach(fill);
    let loading = true;
    const body = document.createElement('div');
    const draw = r => {
      const tr = body.querySelector(`tr[data-r="${rows.indexOf(r)}"]`);
      const c = r.items[r.i];
      tr.innerHTML = `<td><input type="checkbox" data-on ${r.on ? 'checked' : ''}></td>
        <td>${thumb(c?.image_url || r.p.image_url, r.p.title)}</td>
        <td>${esc(r.p.title)}<br>${r.items.length ? `<select class="input input-sm" data-m style="width:220px">${r.items.map((x, n) =>
          `<option value="${n}" ${n === r.i ? 'selected' : ''}>${esc(`${x.title} · ${x.upc}${x.artist_match ? '' : ' · artist differs'}${used(r, x) ? ' · UPC used' : ''}`)}</option>`).join('')}</select>`
          : `<span class="muted">${r.done ? 'No match' : 'Loading…'}</span>`}</td>
        ${COLS.map(k => `<td><input class="input input-sm" data-k="${k}" value="${esc(r.f[k])}" style="width:${['title', 'vendor', 'attributes'].includes(k) ? 180 : 100}px"></td>`).join('')}`;
    };
    body.innerHTML = `<div class="muted">${data.total} products</div>
      <div class="table-wrap modal-fit"><table class="variants-table">
      <thead><tr><th></th><th></th><th>Product / match</th>${COLS.map(k => `<th>${k}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((_, n) => `<tr data-r="${n}"></tr>`).join('')}</tbody></table></div>`;
    rows.forEach(draw);
    const row = e => rows[e.target.closest('tr[data-r]').dataset.r];
    body.addEventListener('input', e => { if (e.target.dataset.k) row(e).f[e.target.dataset.k] = e.target.value.trim(); });
    body.addEventListener('change', e => {
      if (e.target.matches('[data-on]')) row(e).on = e.target.checked;
      if (e.target.matches('[data-m]')) { const r = row(e); r.i = +e.target.value; fill(r); draw(r); }
    });
    const approve = async btn => {
      if (loading) return Toast.info('Still loading');
      const chosen = rows.filter(r => r.on);
      if (!chosen.length) return Toast.info('Nothing selected');
      const { results, errors, dry } = await pushEach(btn, chosen, async (r, resolutions) => ({
        errors: [],
        ...await API.put(`/api/products/${encodeURIComponent(r.p.product_id)}`, { ...payload(r), resolutions }),
      }));
      const saved = results.filter(x => !x.conflicts?.length && !x.skipped).length;
      pushToast({ errors, dry }, `Saved ${saved}`);
      Modal.close();
      this._load();
    };
    Modal.open({ title: 'Review defaults', body, width: '98vw', buttons: [
      { label: 'Approve selected', cls: 'btn-primary', onClick: approve },
      ...(page * 25 < data.total ? [{ label: 'Next 25', onClick: () => this._openDefaults(page + 1) }] : []),
      { label: 'Close', onClick: Modal.close },
    ] });
    for (const r of rows) {
      if (!body.isConnected) return;
      try {
        ({ items: r.items } = await API.get(`/api/products/${encodeURIComponent(r.p.product_id)}/webami-suggestions`));
      } catch (e) { Toast.error(e.message); }
      const strong = r.items.filter(c => c.artist_match && c.upc_match);
      const auto = r.items.length === 1 && r.items[0].artist_match ? r.items[0]
        : strong.length === 1 ? strong[0] : null;
      r.i = Math.max(0, r.items.indexOf(auto));
      r.on = !!auto && !used(r, auto);
      r.done = true;
      fill(r);
      draw(r);
    }
    loading = false;
  }
}