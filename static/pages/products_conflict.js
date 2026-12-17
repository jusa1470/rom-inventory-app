import { API } from '../api.js';
import { withConflicts } from '../components/conflicts.js';
import { Dialog } from '../components/dialog.js';
import { Modal } from '../components/modal.js';
import { Toast } from '../components/toast.js';
import { Fmt, esc, splitVariantTitle } from '../util.js';

/** @typedef {import("./products_types.js").ProductPageMethods} ProductPageMethods */

const nz = (s) => String(s || "").trim().toLowerCase();
const eq = (x, y) => nz(x) === nz(y);
const mark = (ok) => `<span style="color:var(--${ok ? "green" : "orange"})">${ok ? "✓" : "≠"}</span>`;
const cell = (v, ok) => `${esc(v || "—")} ${mark(ok)}`;
const vt = (o) => esc(o.variants.map((v) => v.title || "—").join(" · ") || "—");
const score = (m) => (m.upc === "same" ? 10 : 0) + m.e + m.c + m.a;
/** @param {Record<string, any>} [v] */
const strip = ({ id, inventory_item_id, media_id, barcode, image_url, inventory_quantity, ...rest } = {}) => rest;

function cmpV(a, b) {
  const A = splitVariantTitle(a.title), B = splitVariantTitle(b.title);
  const upc = a.upc && b.upc ? (a.upc === b.upc ? "same" : "diff") : "n/a";
  return { e: eq(A.e, B.e), c: eq(A.c, B.c), a: eq(A.a, B.a), upc };
}

function sameBody(cur, ex, msg) {
  const body = document.createElement("div");
  body.innerHTML = `<div class="muted">${esc(msg || "Handle already in use. Is this the same product?")}</div>
    <div class="table-wrap" style="margin-top:12px"><table class="variants-table">
    <thead><tr><th></th><th>Current</th><th>Existing</th></tr></thead><tbody>
    ${[["Title", "title"], ["Vendor", "vendor"], ["Handle", "handle"], ["Type", "type"],
       ["Category", "category_name"], ["UPC", "upc"]].map(([l, k]) =>
      `<tr><td>${l}</td><td>${esc(cur[k] || "—")}</td><td>${esc(ex[k] || "—")}</td></tr>`).join("")}
    <tr><td>Variants</td><td>${vt(cur)}</td><td>${vt(ex)}</td></tr>
    </tbody></table></div>`;
  return body;
}

function mergeRow(x, i, def, cvv) {
  const m = cmpV(cvv, x), t = splitVariantTitle(x.title);
  const badge = m.upc === "same" ? '<span class="badge badge-new">UPC match</span>'
    : m.e && m.c && m.a ? '<span class="badge badge-active">Same title</span>'
    : '<span class="badge badge-used">Different</span>';
  return `<tr>
    <td><input type="radio" name="tv" value="${i}" ${i === def ? "checked" : ""}></td>
    <td>${cell(t.e, m.e)}</td><td>${cell(t.c, m.c)}</td><td>${cell(t.a, m.a)}</td>
    <td class="mono">${esc(x.upc || "—")} ${m.upc === "n/a" ? "" : mark(m.upc === "same")}</td>
    <td class="num">${Fmt.price(x.cost)}</td><td class="num">${Fmt.price(x.price)}</td>
    <td class="num">${x.inventory_quantity ?? 0}</td><td>${badge}</td></tr>`;
}

function mergeBody(cv, cvv, ex, def) {
  const n = splitVariantTitle(cvv.title);
  const body = document.createElement("div");
  body.innerHTML = `
    <div class="muted">Current variant</div>
    <div class="ev-list" style="margin:6px 0 12px"><div class="ev-item">
      <span>${esc(cvv.title || "—")}</span>
      <span class="mono muted">${esc(cvv.upc || "no UPC")}</span>
      <span class="muted">cost ${esc(cv?.cost ?? "—")} · price ${esc(cv?.price ?? "—")}</span></div></div>
    <div class="muted">Existing variants (select merge target)</div>
    <div class="table-wrap" style="margin-top:6px"><table class="variants-table">
      <thead><tr><th></th><th>Edition</th><th>Color</th><th>Attributes</th><th>UPC</th>
        <th class="num">Cost</th><th class="num">Price</th><th class="num">Qty</th><th>Match</th></tr></thead>
      <tbody>
      <tr style="background:var(--bg-raised)"><td>new</td>
        <td>${esc(n.e)}</td><td>${esc(n.c || "—")}</td><td>${esc(n.a || "—")}</td>
        <td class="mono">${esc(cvv.upc || "—")}</td>
        <td class="num">${esc(cv?.cost ?? "—")}</td><td class="num">${esc(cv?.price ?? "—")}</td><td></td><td></td></tr>
      ${ex.variants.map((x, i) => mergeRow(x, i, def, cvv)).join("")}</tbody></table></div>`;
  return body;
}

export class ProductConflict {
  /** @this {ProductPageMethods} */
  async _handleConflict(p, product, variants, ex, o = {}) {
    const back = o.onCancel || (() => this._openEdit(p));
    const same = await new Promise((res) => {
      Modal.open({ title: "Product already exists", body: sameBody({ ...p, ...product }, ex, o.msg),
        width: "900px", buttons: [
          { label: "Yes - same product", cls: "btn-primary", onClick: () => res(true) },
          { label: "No - new product", onClick: () => res(false) },
          { label: "Cancel", onClick: () => { res(null); back(); } },
        ] });
    });
    if (same === null) return;
    if (same === false) return o.onNo ? o.onNo() : this._saveNewHandle(p, product, variants);
    return this._openMerge(p, product, variants, ex, back);
  }

  /** @this {ProductPageMethods} */
  async _saveNewHandle(p, product, variants) {
    const h = await Dialog.prompt("New handle for this product:", `${product.handle}-2`);
    if (!h) return this._openEdit(p);
    try {
      await withConflicts((resolutions) => API.put(
        `/api/products/${encodeURIComponent(p.product_id)}`,
        { product: { ...product, handle: h.trim() }, variants, resolutions, base: p }));
      Modal.close();
      Toast.success("Saved as new product");
      this._load();
    } catch (e) { Toast.error(e.message); }
  }

  /** @this {ProductPageMethods} */
  _openMerge(p, product, variants, ex, back) {
    const cv = variants.find((v) => !v.id) || variants[0];
    const prod = { ...product };
    delete prod.handle;
    const cvv = { title: cv?.title ?? p.variants[0]?.title, upc: cv?.upc ?? p.variants[0]?.upc };
    const scores = ex.variants.map((x) => score(cmpV(cvv, x)));
    const def = Math.max(0, scores.indexOf(Math.max(...scores, 0)));
    const body = mergeBody(cv, cvv, ex, def);
    const finish = async (vs) => {
      try {
        await withConflicts((resolutions) => API.put(
          `/api/products/${encodeURIComponent(ex.product_id)}`,
          { product: prod, variants: vs, resolutions, base: ex }));
        await API.delete(`/api/products/${encodeURIComponent(p.product_id)}`);
        const fresh = await API.get(`/api/products/${encodeURIComponent(ex.product_id)}`);
        Modal.close();
        this._load();
        this._openEdit(fresh);
      } catch (e) { Toast.error(e.message); }
    };
    const merge = async () => {
      const sel = /** @type {HTMLInputElement | null} */ (body.querySelector("[name=tv]:checked"));
      if (!sel) return;
      const m = ex.variants[+sel.value], c = cmpV(cvv, m);
      if (c.upc === "diff" && !await Dialog.confirm("UPCs differ. Merge anyway (UPC will be overwritten)?", { danger: true })) return;
      if (!(c.e && c.c && c.a) && !await Dialog.confirm("Variant titles differ. Merge anyway (title will be overwritten)?", { danger: true })) return;
      finish(cv && m ? [{ id: m.variant_id, ...strip(cv) }] : []);
    };
    const addNew = () => {
      if (!cv) return Toast.error("No variant data");
      if (ex.variants.some((x) => { const m = cmpV(cvv, x); return m.e && m.c && m.a; }))
        return Toast.error("Same Edition | Color | Attributes already exists - merge or change the title");
      finish([{ ...strip(cv),
        inventory_quantity: cv.inventory_quantity ?? p.variants[0]?.inventory_quantity ?? 0,
        image_url: cv.image_url || p.images?.[0]?.url }]);
    };
    Modal.open({ title: "Merge or add variant?", body, width: "900px", buttons: [
      { label: "Merge into selected", cls: "btn-primary", onClick: merge },
      { label: "New variant", onClick: addNew },
      { label: "Cancel", onClick: back },
    ] });
  }
}