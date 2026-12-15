import { API } from '../api.js';
import { withConflicts } from '../components/conflicts.js';
import { Dialog } from '../components/dialog.js';
import { Modal } from '../components/modal.js';
import { Toast } from '../components/toast.js';
import { Fmt, esc, splitVariantTitle } from '../util.js';

/** @typedef {import("./products_types.js").ProductPageMethods} ProductPageMethods */

export class ProductConflict {
    /** @this {ProductPageMethods} */
    async _handleConflict(p, product, variants, ex, o = {}) {
      const back = o.onCancel || (() => this._openEdit(p));
      const cur = { ...p, ...product };
      const parts = splitVariantTitle;
      const nz = (s) => String(s || "").trim().toLowerCase();
      const cmpV = (a, b) => {
        const A = parts(a.title), B = parts(b.title);
        const eq = (x, y) => nz(x) === nz(y);
        const upc = a.upc && b.upc ? (a.upc === b.upc ? "same" : "diff") : "n/a";
        return { e: eq(A.e, B.e), c: eq(A.c, B.c), a: eq(A.a, B.a), upc };
      };
      const score = (m) => (m.upc === "same" ? 10 : 0) + m.e + m.c + m.a;
      const mark = (ok) => `<span style="color:var(--${ok ? "green" : "orange"})">${ok ? "✓" : "≠"}</span>`;
      const cell = (v, ok) => `${esc(v || "—")} ${mark(ok)}`;
      const vt = (o) => esc(o.variants.map((v) => v.title || "—").join(" · ") || "—");
      const same = await new Promise((res) => {
        const body = document.createElement("div");
        body.innerHTML = `<div class="muted">${esc(o.msg || "Handle already in use. Is this the same product?")}</div>
          <div class="table-wrap" style="margin-top:12px"><table class="variants-table">
          <thead><tr><th></th><th>Current</th><th>Existing</th></tr></thead><tbody>
          ${[["Title", "title"], ["Vendor", "vendor"], ["Handle", "handle"], ["Type", "type"],
             ["Category", "category_name"], ["UPC", "upc"]].map(([l, k]) =>
            `<tr><td>${l}</td><td>${esc(cur[k] || "—")}</td><td>${esc(ex[k] || "—")}</td></tr>`).join("")}
          <tr><td>Variants</td><td>${vt(cur)}</td><td>${vt(ex)}</td></tr>
          </tbody></table></div>`;
        Modal.open({ title: "Product already exists", body, width: "900px", buttons: [
          { label: "Yes - same product", cls: "btn-primary", onClick: () => res(true) },
          { label: "No - new product", onClick: () => res(false) },
          { label: "Cancel", onClick: () => { res(null); back(); } },
        ] });
      });
      if (same === null) return;
  
      if (same === false) {
        if (o.onNo) return o.onNo();
        const h = await Dialog.prompt("New handle for this product:", `${product.handle}-2`);
        if (!h) return this._openEdit(p);
        try {
          await withConflicts(resolutions => API.put(
            `/api/products/${encodeURIComponent(p.product_id)}`,
            { product: { ...product, handle: h.trim() }, variants, resolutions, base: p }
          ));
          Modal.close();
          Toast.success("Saved as new product");
          this._load();
        } catch (e) { Toast.error(e.message); }
        return;
      }
  
      const cv = variants.find((v) => !v.id) || variants[0];
      const { handle, ...prod } = product;
      const cvT = cv?.title ?? p.variants[0]?.title;
      const cvU = cv?.upc ?? p.variants[0]?.upc;
      const cvv = { title: cvT, upc: cvU };
      const scores = ex.variants.map((x) => score(cmpV(cvv, x)));
      const best = Math.max(...scores, 0);
      const def = Math.max(0, scores.indexOf(best));
      const ncv = parts(cvT);
      const body = document.createElement("div");
      body.innerHTML = `
        <div class="muted">Current variant</div>
        <div class="ev-list" style="margin:6px 0 12px"><div class="ev-item">
          <span>${esc(cv?.title || p.variants[0]?.title || "—")}</span>
          <span class="mono muted">${esc(cv?.upc || "no UPC")}</span>
          <span class="muted">cost ${esc(cv?.cost ?? "—")} · price ${esc(cv?.price ?? "—")}</span></div></div>
        <div class="muted">Existing variants (select merge target)</div>
        <div class="table-wrap" style="margin-top:6px"><table class="variants-table">
          <thead><tr><th></th><th>Edition</th><th>Color</th><th>Attributes</th><th>UPC</th>
            <th class="num">Cost</th><th class="num">Price</th><th class="num">Qty</th><th>Match</th></tr></thead>
          <tbody>
          <tr style="background:var(--bg-raised)"><td>new</td>
            <td>${esc(ncv.e)}</td><td>${esc(ncv.c || "—")}</td><td>${esc(ncv.a || "—")}</td>
            <td class="mono">${esc(cvU || "—")}</td>
            <td class="num">${esc(cv?.cost ?? "—")}</td><td class="num">${esc(cv?.price ?? "—")}</td><td></td><td></td></tr>
          ${ex.variants.map((x, i) => {
            const m = cmpV(cvv, x), t = parts(x.title);
            const full = m.e && m.c && m.a;
            return `<tr>
            <td><input type="radio" name="tv" value="${i}" ${i === def ? "checked" : ""}></td>
            <td>${cell(t.e, m.e)}</td><td>${cell(t.c, m.c)}</td><td>${cell(t.a, m.a)}</td>
            <td class="mono">${esc(x.upc || "—")} ${m.upc === "n/a" ? "" : mark(m.upc === "same")}</td>
            <td class="num">${Fmt.price(x.cost)}</td><td class="num">${Fmt.price(x.price)}</td>
            <td class="num">${x.inventory_quantity ?? 0}</td>
            <td>${m.upc === "same" ? '<span class="badge badge-new">UPC match</span>'
              : full ? '<span class="badge badge-active">Same title</span>'
              : '<span class="badge badge-used">Different</span>'}</td></tr>`;
          }).join("")}</tbody></table></div>
        <div id="tv-note" class="muted" style="margin-top:8px"></div>`;
      const finish = async (vs) => {
        try {
          await withConflicts(resolutions => API.put(
            `/api/products/${encodeURIComponent(ex.product_id)}`, 
            { product: prod, variants: vs, resolutions, base: ex })
          );
          await API.delete(`/api/products/${encodeURIComponent(p.product_id)}`);
          const fresh = await API.get(`/api/products/${encodeURIComponent(ex.product_id)}`);
          Modal.close();
          this._load();
          this._openEdit(fresh);
        } catch (e) { Toast.error(e.message); }
      };
      /** @param {Record<string, any>} [variant] */
      const strip = ({ id, inventory_item_id, media_id, barcode, image_url,
                       inventory_quantity, ...rest } = {}) => rest;
      Modal.open({ title: "Merge or add variant?", body, width: "900px", buttons: [
        { label: "Merge into selected", cls: "btn-primary", onClick: async () => {
          const selected = /** @type {HTMLInputElement | null} */ (
            body.querySelector("[name=tv]:checked")
          );
          if (!selected) return;
          
          const m = ex.variants[+selected.value];
          const c = cmpV(cvv, m);
          if (c.upc === "diff" && !await Dialog.confirm("UPCs differ. Merge anyway (UPC will be overwritten)?", { danger: true })) return;
          if (!(c.e && c.c && c.a) && !await Dialog.confirm("Variant titles differ. Merge anyway (title will be overwritten)?", { danger: true })) return;
          finish(cv && m ? [{ id: m.variant_id, ...strip(cv) }] : []);
        } },
        { label: "New variant", onClick: () => {
          if (!cv) return Toast.error("No variant data");
          const dup = ex.variants.find((x) => {
            const m = cmpV({ title: cv.title, upc: cv.upc }, x);
            return m.e && m.c && m.a;
          });
          if (dup) return Toast.error("Same Edition | Color | Attributes already exists - merge or change the title");
          finish([{ ...strip(cv),
            inventory_quantity: cv.inventory_quantity ?? p.variants[0]?.inventory_quantity ?? 0,
            image_url: cv.image_url || p.images?.[0]?.url }]);
        } },
        { label: "Cancel", onClick: back },
      ] });
    }
}