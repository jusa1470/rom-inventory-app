const COLOR_RE = /\bvinyl\b|picture disc|zoetrope|^\d+-inch/i;
const ATTR_RE = /^\d{3}g\b|\d+\s*lp'?s\b|\b(import|bonus|poster|booklet|sticker|lithograph|gatefold|signed|download|box set|insert|calendar|photo|mono|extended play|die-cut|mask cover)\b/i;

export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstChild;
}

export function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function toDate(v) {
  let s = String(v).replace(' ', 'T');
  if (!/[zZ]|[+-]\d\d:\d\d$/.test(s)) s += 'Z';
  return new Date(s);
}

export const Fmt = {
  price: v => {
    const n = parseFloat(v);
    return Number.isNaN(n) ? '—' : `$${n.toFixed(2)}`;
  },
  date: v => (v ? toDate(v).toLocaleDateString() : '—'),
  datetime: v => (v ? toDate(v).toLocaleString() : '—'),
  qty: v => (v != null ? v : '—'),
  upc: v => v || '—',
};

export function truncCell(text) {
  const t = String(text ?? '');
  return `<span class="cell-truncate" title="${esc(t)}">${esc(t || '—')}</span>`;
}

export function thumb(url, title) {
  if (url) {
    return `<img class="product-thumb" src="${esc(url)}" alt="${esc(title)}" onerror="this.style.display='none'">`;
  }
  return '<div class="product-thumb-placeholder">♫</div>';
}

export function statusBadge(status) {
  const map = { ACTIVE: 'badge-active', DRAFT: 'badge-draft', ARCHIVED: 'badge-draft' };
  return `<span class="badge ${map[status] || 'badge-draft'}">${esc(status || '?')}</span>`;
}

export function debounce(fn, ms = 300) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function buildPager(container, { page, per_page, total }, onPage) {
  const pages = Math.max(1, Math.ceil(total / per_page));
  const from = total ? (page - 1) * per_page + 1 : 0;
  const to = Math.min(page * per_page, total);
  const summary = total
    ? `Showing ${from}–${to} of ${total.toLocaleString()}`
    : 'No results';
  container.innerHTML = `
      <div class="pager">
        <button class="btn btn-ghost btn-sm" data-p="${page - 1}" ${page <= 1 ? 'disabled' : ''}>‹ Prev</button>
        <span class="muted">Page ${page} of ${pages}</span>
        <button class="btn btn-ghost btn-sm" data-p="${page + 1}" ${page >= pages ? 'disabled' : ''}>Next ›</button>
        <span class="muted pager-summary">${summary}</span>
      </div>`;
  container.querySelectorAll('[data-p]').forEach(btn =>
    btn.addEventListener('click', () => onPage(+btn.dataset.p)));
}

export function variantTitle(edition, color, attrs) {
  const none = s => !s || s.toLowerCase() === 'none';
  return [edition || 'Standard', none(color) ? null : color, none(attrs) ? null : attrs]
    .filter(Boolean).join(' | ');
}

export const WEBAMI_URL = 'https://webami.aent.com';

export function splitVariantTitle(t) {
  const [e, ...rest] = String(t || "").split(" | ");
  let c = "", a = "";
  for (const x of rest) {
    if (!c && COLOR_RE.test(x) && !ATTR_RE.test(x.split(",")[0])) c = x;
    else a = a ? `${a}, ${x}` : x;
  }
  return { e: e || "Standard", c, a };
}

export const sellPrice = cost => (cost / 0.66).toFixed(2);

export function mixin(target, ...sources) {
  for (const source of sources) {
    const { constructor, ...methods } = Object.getOwnPropertyDescriptors(source.prototype);
    Object.defineProperties(target.prototype, methods);
  }
}

/**
 * @param {unknown} e
 */
export const errorMessage = (e) =>
  e instanceof Error ? e.message : String(e);

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function bindSearch(input, value, onChange) {
  input.value = value;
  input.addEventListener('input', debounce(e => onChange(e.target.value.trim())));
}

/** Pagers live at #{prefix}pager-top / #{prefix}pager-bottom. */
export function drawPagers(c, prefix, data, onPage) {
  for (const pos of ['top', 'bottom']) buildPager(c.querySelector(`#${prefix}pager-${pos}`), data, onPage);
}

export function dimPagers(c, prefix, on) {
  for (const pos of ['top', 'bottom']) c.querySelector(`#${prefix}pager-${pos}`).style.opacity = on ? '0.4' : '';
}

export const qs = (root, sel) => /** @type {any} */ (root.querySelector(sel));
export const qsa = (root, sel) => /** @type {any[]} */ ([...root.querySelectorAll(sel)]);