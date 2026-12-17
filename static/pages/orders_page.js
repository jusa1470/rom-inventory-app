import { API } from '../api.js';
import { withConflicts } from '../components/conflicts.js';
import { Dialog } from '../components/dialog.js';
import { Modal } from '../components/modal.js';
import { Toast } from '../components/toast.js';
import { Fmt, WEBAMI_URL, bindSearch, buildPager, debounce, drawPagers, esc, truncCell } from '../util.js';
import { orderView } from './orders_view.js';
import { ReviewPage } from './review_page.js';

export class OrdersPage {
  constructor() {
    this.page = 1;
    this.q = '';
    this._request = 0;
    this.status = '';
    this.item = { q: '', sort: 'position', dir: 'asc', only: '' };
    this.draft = {};
  }

  destroy() {}

  async render(container) {
    this.c = container;
    await this._showList();
  }

  async _showList() {
    this._order = null;
    this.item = { q: '', sort: 'position', dir: 'asc', only: '' };
    this.c.innerHTML = `
      <div class="page">
        <div class="page-title">Orders</div>
        <div class="search-row" style="align-items:center">
          <input class="input" id="o-search" placeholder="Search order #, name, UPC, title, artist…">
          <select class="input" id="o-status" style="max-width:160px">
            <option value="">All orders</option><option value="outstanding">Outstanding</option>
            <option value="open">Open</option><option value="partial">Partial</option>
            <option value="complete">Complete</option>
          </select>
          <button class="btn btn-ghost btn-sm" id="o-out">Outstanding items</button>
          <button class="btn btn-primary btn-sm" id="o-queue">Review queue (<span id="o-qcount">0</span>)</button>
        </div>
        <div id="o-pager-top"></div>
        <div class="table-wrap">
          <table>
            <thead><tr>
              <th>Order #</th><th>Name</th><th>Date</th>
              <th class="num">SKUs</th><th class="num">Total qty</th>
              <th style="width:160px">Progress</th><th>Status</th><th></th>
            </tr></thead>
            <tbody id="o-body"></tbody>
          </table>
        </div>
        <div id="o-pager-bottom"></div>
      </div>`;
      bindSearch(this.c.querySelector('#o-search'), this.q, q => {
        this.q = q;
        this.page = 1;
        this._load();
      });
    const st = this.c.querySelector('#o-status');
    st.value = this.status;
    st.addEventListener('change', () => { this.status = st.value; this.page = 1; this._load(); });
    this.c.querySelector('#o-out').addEventListener('click', () => this._outstanding());
    this.c.querySelector('#o-queue').addEventListener('click', () => this._showReview());
    this._qcount();
    await this._load();
  }

  _showReview() {
    const from = this._order;
    this._order = null;
    this._review = new ReviewPage(() => (from ? this._openOrder(from) : this._showList()));
    return this._review.render(this.c);
  }

  async _qcount() {
    try {
      const { count } = await API.get('/api/orders/queue/count');
      const el = this.c.querySelector('#o-qcount');
      if (el) el.textContent = count;
    } catch (_) { /* non-critical */ }
  }

  async _load() {
    const body = this.c.querySelector('#o-body');
    const request = ++this._request;
    try {
      const params = new URLSearchParams({ page: String(this.page) });
      if (this.q) params.set('q', this.q);
      if (this.status) params.set('status', this.status);
      const data = await API.get(`/api/orders?${params}`);
      if (request !== this._request || !body.isConnected) return;
      body.innerHTML = data.items.length ? data.items.map(o => `
        <tr>
          <td class="mono">${esc(o.number)}</td>
          <td>${truncCell(o.name)}</td>
          <td>${Fmt.datetime(o.submitted_at)}</td>
          <td class="num">${o.sku_count}</td>
          <td class="num">${o.total_qty}</td>
          <td><div class="progress-bar-wrap" style="margin:0 0 4px"><div class="progress-bar"
            style="width:${o.total_qty ? Math.min(100, Math.round(o.received / o.total_qty * 100)) : 0}%"></div></div>
            <span class="muted">${o.received}/${o.total_qty}</span></td>
          <td><span class="badge ${{ open: 'badge-draft', partial: 'badge-used', complete: 'badge-new' }[o.status]}">${esc(o.status)}</span></td>
          <td><button class="btn btn-ghost btn-sm" data-id="${esc(o.guid)}">View</button></td>
        </tr>`).join('')
        : '<tr><td colspan="8" class="empty-cell">No orders found</td></tr>';
      body.querySelectorAll('button[data-id]').forEach(b =>
        b.addEventListener('click', () => this._openOrder(b.dataset.id)));
        drawPagers(this.c, 'o-', data, p => { this.page = p; this._load(); });
    } catch (e) {
      if (request === this._request && body.isConnected) {
        body.innerHTML = `<tr><td colspan="8" class="empty-cell">${esc(e.message)}</td></tr>`;
      }
    }
  }

  async _openOrder(guid) {
    let o;
    try {
      const p = new URLSearchParams({ q: this.item.q, sort: this.item.sort, dir: this.item.dir, only: this.item.only });
      o = await API.get(`/api/orders/${encodeURIComponent(guid)}?${p}`);
    } catch (e) {
      Toast.error(e.message);
      return;
    }
    const same = this._order === guid;
    const top = same ? this.c.scrollTop : 0;
    const tableTop = same ? this.c.querySelector('.table-wrap')?.scrollTop || 0 : 0;
    this._order = guid;
    const d = (this.draft[guid] ||= {});
    this.c.innerHTML = orderView(o, this.item, d);
    this.c.scrollTop = top;
    this.c.querySelector('.table-wrap').scrollTop = tableTop;
    this._bindOrder(guid, d);
  }

  _bindOrder(guid, d) {
    this.c.querySelector('#o-back').addEventListener('click', () => this._showList());
    this.c.querySelectorAll('button[data-pid]').forEach(b =>
      b.addEventListener('click', () => this._openProduct(b.dataset.pid)));
    this.c.querySelectorAll('[data-recv]').forEach(i => i.addEventListener('input', () => {
      if (+i.value > +i.dataset.left) i.value = i.dataset.left;
      d[i.dataset.recv] = i.value;
    }));
    this.c.querySelector('#o-all').addEventListener('click', () =>
      this.c.querySelectorAll('[data-recv]').forEach(i => {
        i.value = i.dataset.left;
        i.dispatchEvent(new Event('input'));
      }));
    this.c.querySelectorAll('th[data-sort]').forEach(th => th.addEventListener('click', () => {
      const k = th.dataset.sort;
      if (!k) return;
      this.item.dir = this.item.sort === k && this.item.dir === 'asc' ? 'desc' : 'asc';
      this.item.sort = k;
      this._openOrder(guid);
    }));
    this.c.querySelector('#i-only').addEventListener('change', e => { this.item.only = e.target.value; this._openOrder(guid); });
    this.c.querySelector('#i-q').addEventListener('input', debounce(async e => {
      this.item.q = e.target.value;
      await this._openOrder(guid);
      const input = this.c.querySelector('#i-q');
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }));
    this.c.querySelector('#o-queue2').addEventListener('click', () => this._showReview());
    this.c.querySelector('#o-hist').addEventListener('click', () => this._receipts(guid));
    const add = async (upcs, dflt = 0) => {
      const lines = upcs.map(u => ({ upc: u, qty: parseInt(d[u], 10) || dflt })).filter(l => l.qty > 0);
      if (!lines.length) return Toast.info('Nothing entered');
      try {
        await API.post(`/api/orders/${encodeURIComponent(guid)}/stage`, { lines });
        lines.forEach(l => delete d[l.upc]);
        Toast.success(`Added ${lines.length} to review queue`);
        await this._openOrder(guid);
      } catch (e) { Toast.error(e.message); }
    };
    this.c.querySelectorAll('[data-add]').forEach(b =>
      b.addEventListener('click', () => add([b.dataset.add], 1)));
    this.c.querySelectorAll('[data-recv]').forEach(i => i.addEventListener('keydown', e => {
      if (e.key === 'Enter') add([i.dataset.recv], 1);
    }));
    this.c.querySelector('#o-addall').addEventListener('click', () => add(Object.keys(d)));
    this.c.querySelector('#o-clear').addEventListener('click', () => {
      Object.keys(d).forEach(x => delete d[x]);
      this.c.querySelectorAll('[data-recv]').forEach(i => { i.value = ''; });
    });
  }
  

  async _openProduct(id) {
    let p;
    try {
      p = await API.get(`/api/orders/products/${encodeURIComponent(id)}`);
    } catch (e) {
      Toast.error(e.message);
      return;
    }
    const item = (label, value, cls = '') => `
      <div><div class="input-label">${label}</div>
      <div class="detail-value ${cls}">${esc(value || '—')}</div></div>`;
    const body = document.createElement('div');
    body.innerHTML = `
      <div class="detail-grid">
        ${item('Title', p.title)}
        ${item('Artist', p.artist)}
        ${item('Vendor', p.vendor)}
        ${item('Type', p.product_type)}
        ${item('SKU', p.sku, 'mono')}
        ${item('UPC', p.upc, 'mono')}
        ${item('List price', p.price != null ? Fmt.price(p.price) : '')}
        ${item('Your price', p.your_price != null ? Fmt.price(p.your_price) : '')}
        ${item('WebAMI ID', p.wmsid, 'mono')}
        ${item('Last synced', Fmt.datetime(p.last_synced))}
        ${p.href ? `<div><div class="input-label">WebAMI</div>
          <a href="${esc(WEBAMI_URL + p.href)}" target="_blank" rel="noopener">Open product page ↗</a></div>` : ''}
      </div>
      <div class="section-label">Known IDs (${p.ids.length})</div>
      <div class="table-wrap">
        <table class="variants-table">
          <thead><tr><th>Kind</th><th>Value</th><th>First seen</th><th>Last seen</th></tr></thead>
          <tbody>
            ${p.ids.map(i => `
              <tr>
                <td>${esc(i.kind)}</td>
                <td class="mono">${esc(i.value)}</td>
                <td>${Fmt.datetime(i.first_seen)}</td>
                <td>${Fmt.datetime(i.last_seen)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
    Modal.open({
      title: p.title || 'Product',
      body,
      width: '800px',
      buttons: [{ label: 'Close', onClick: Modal.close }],
    });
  }

  async _outstanding() {
    let items;
    try { ({ items } = await API.get('/api/orders/outstanding')); } catch (e) { return Toast.error(e.message); }
    const body = document.createElement('div');
    body.innerHTML = items.length ? `<div class="table-wrap modal-fit"><table class="variants-table">
      <thead><tr><th>Artist</th><th>Title</th><th>UPC</th><th class="num">Ordered</th>
        <th class="num">Received</th><th class="num">Outstanding</th><th class="num">Orders</th></tr></thead>
      <tbody>${items.map(r => `<tr>
        <td>${truncCell(r.artist)}</td><td>${truncCell(r.title)}</td><td class="mono">${esc(r.upc)}</td>
        <td class="num">${r.ordered}</td><td class="num">${r.received}</td>
        <td class="num">${r.ordered - r.received}</td><td class="num">${r.orders}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="muted">Nothing outstanding</div>';
      Modal.open({ title: `Outstanding items (${items.length})`, body, width: '96vw',
        buttons: [
          { label: 'Download CSV', cls: 'btn-primary', onClick: () => {
            const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
            const csv = ['Artist,Title,UPC,Ordered,Received,Outstanding,Orders',
              ...items.map(r => [r.artist, r.title, r.upc, r.ordered, r.received, r.ordered - r.received, r.orders].map(q).join(','))].join('\n');
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
            a.download = 'outstanding.csv';
            a.click();
          } },
          { label: 'Close', onClick: Modal.close },
        ] });
  }

  async _receipts(guid) {
    let items;
    try { ({ items } = await API.get(`/api/orders/${encodeURIComponent(guid)}/receipts`)); }
    catch (e) { return Toast.error(e.message); }
    const body = document.createElement('div');
    body.innerHTML = items.length ? `<div class="table-wrap modal-fit"><table class="variants-table">
      <thead><tr><th>Date</th><th>Title</th><th>UPC</th><th class="num">Qty</th><th></th></tr></thead>
      <tbody>${items.map(r => `<tr>
        <td>${Fmt.datetime(r.created_at)}</td><td>${truncCell(r.title)}</td>
        <td class="mono">${esc(r.upc)}</td><td class="num">${r.qty}</td>
        <td>${r.reversed_at ? '<span class="badge badge-draft">Undone</span>'
          : `<button class="btn btn-ghost btn-sm" data-undo="${r.id}">Undo</button>`}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="muted">No receipts</div>';
    body.querySelectorAll('[data-undo]').forEach(b => b.addEventListener('click', async () => {
      if (!await Dialog.confirm('Undo this receipt? Inventory will be reduced.', { danger: true })) return;
      try {
        const r = await withConflicts(resolutions => API.post(`/api/orders/receipts/${b.dataset.undo}/undo`, { resolutions }))
        if (r.dry_run) return Toast.warning('Test mode: nothing written');
        Toast.success('Receipt undone');
        Modal.close();
        this._openOrder(guid);
      } catch (e) { Toast.error(e.message); }
    }));
    Modal.open({ title: 'Receipts', body, width: '800px',
      buttons: [{ label: 'Close', onClick: Modal.close }] });
  }
}