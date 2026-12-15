import { API } from '../api.js';
import { delChecked, withConflicts } from '../components/conflicts.js';
import { Dialog } from '../components/dialog.js';
import { Modal } from '../components/modal.js';
import { Toast } from '../components/toast.js';
import { Fmt, esc, thumb, truncCell } from '../util.js';
import { listText } from './products_utils.js';

/** @typedef {import("./products_types.js").ProductPageMethods} ProductPageMethods */

const UPC_LEVEL = "product"; // switch to 'variant' once UPCs move to variants

export class ProductDetail {

    /** @this {ProductPageMethods} */
    async _openDetail(productId) {
        let p;
        try {
          p = await API.get(`/api/products/${encodeURIComponent(productId)}`);
        } catch (e) {
          Toast.error(e.message);
          return;
        }
        let vch = {};
        try {
          vch = (await API.get(`/api/products/${encodeURIComponent(productId)}/variant-channels`)).items;
        } catch (_) {}
        const item = (label, value) => `
          <div>
            <div class="input-label">${label}</div>
            <div class="detail-value">${esc(value || "—")}</div>
          </div>`;
    
        const body = document.createElement("div");
        body.innerHTML = `
          <div class="detail-grid">
            ${item("Vendor", p.vendor)}
            ${item("Handle", p.handle)}
            ${item("Status", p.status)}
            ${item("Category", p.category_name)}
            ${item("Product type", p.product_type)}
            ${item("Genres", listText(p.genres))}
            ${item("Type", p.type)}
            ${item("UPC", p.upc)}
            ${item("Tags", listText(p.tags))}
            ${item("Last synced", Fmt.datetime(p.last_synced))}
          </div>
          ${p.images.length
            ? `
            <div class="section-label">Product images (${p.images.length})</div>
            <div class="image-strip">
              ${p.images.map((img) => `<img src="${esc(img.url)}" alt="${esc(p.title)}">`).join("")}
            </div>`
            : ""
          }
          <div class="section-label">Variants (${p.variants.length})</div>
          <div class="table-wrap">
            <table class="variants-table">
              <thead><tr>
                <th></th><th>Title</th><th>UPC</th>
                <th class="num">Price</th><th class="num">Cost</th><th class="num">Qty</th>
                <th>Channels</th><th>Weight</th><th>Release date</th><th>Variant tags</th><th>Description</th>
              </tr></thead>
              <tbody>
                ${p.variants
            .map(
              (v) => `
                  <tr>
                    <td>${thumb(v.image_url, v.title)}</td>
                    <td>${truncCell(v.title)}</td>
                    <td class="mono">${esc(Fmt.upc(v.upc))}</td>
                    <td class="num">${Fmt.price(v.price)}</td>
                    <td class="num">${Fmt.price(v.cost)}</td>
                    <td class="num">${Fmt.qty(v.inventory_quantity)}</td>
                    <td>${truncCell((vch[v.variant_id] || []).map((c) => c.name).join(", "))}</td>
                    <td>${v.weight != null ? esc(`${v.weight} ${v.weight_unit || ""}`) : "—"}</td>
                    <td>${esc(v.release_date || "—")}</td>
                    <td>${truncCell(listText(v.variant_tags))}</td>
                    <td>${truncCell(v.description)}</td>
                  </tr>`,
            )
            .join("")}
              </tbody>
            </table>
          </div>`;
    
          try {
            const { items } = await API.get(`/api/products/${encodeURIComponent(productId)}/receipts`);
            if (items.length) body.insertAdjacentHTML("beforeend", `
              <div class="section-label">Receipts (${items.length})</div>
              <div class="table-wrap"><table class="variants-table">
                <thead><tr><th>Date</th><th>Order</th><th>UPC</th><th class="num">Qty</th><th></th></tr></thead>
                <tbody>${items.map((r) => `<tr>
                  <td>${Fmt.datetime(r.created_at)}</td><td class="mono">${esc(r.number)}</td>
                  <td class="mono">${esc(r.upc)}</td><td class="num">${r.qty}</td>
                  <td>${r.reversed_at ? '<span class="badge badge-draft">Undone</span>' : ""}</td></tr>`).join("")}
                </tbody></table></div>`);
          } catch (_) { /* non-critical */ }
    
        Modal.open({
          title: p.title,
          body,
          width: "96vw",
          buttons: [
            { label: "Edit", cls: "btn-primary", onClick: () => this._openEdit(p) },
            { label: "Match WebAMI", onClick: () => this._openMatch(p) },
            {
              label: "Delete product",
              cls: "btn-danger",
              onClick: () => this._delete(p),
            },
            { label: "Close", onClick: Modal.close },
          ],
        });
      }
    
      /** @this {ProductPageMethods} */
      async _openMatch(p, search = false) {
        let items;
        try {
          ({ items } = await API.get(
            `/api/products/${encodeURIComponent(p.product_id)}/webami-suggestions?search=${search}`,
          ));
        } catch (e) {
          Toast.error(e.message);
          return;
        }
        const body = document.createElement("div");
        body.innerHTML = `
          <div class="muted">Current UPC: ${esc(p.upc || "—")} · Vendor: ${esc(p.vendor || "—")}</div>
          <div class="table-wrap" style="margin-top:12px">
            <table class="variants-table">
              <thead><tr><th></th><th>Source</th><th>Title</th><th>Artist</th><th>Format</th>
                <th>UPC</th><th class="num">Price</th></tr></thead>
              <tbody>
                ${items.length
            ? items
              .map(
                (c, i) => `
                  <tr>
                    <td><input type="radio" name="cand" value="${i}" ${i === 0 ? "checked" : ""}></td>
                    <td>${esc(c.source)}${c.artist_match ? "" : " (artist differs)"}</td>
                    <td>${truncCell(c.title)}</td>
                    <td>${truncCell(c.artist)}</td>
                    <td>${esc(c.product_type || "—")}</td>
                    <td class="mono">${esc(c.upc)}</td>
                    <td class="num">${c.price != null ? Fmt.price(c.price) : "—"}</td>
                  </tr>`,
              )
              .join("")
            : '<tr><td colspan="7" class="empty-cell">No matches</td></tr>'
          }
              </tbody>
            </table>
          </div>
          <div class="input-group" style="margin-top:12px">
            <label class="check-row" style="margin-top:0">
              <input type="checkbox" name="upd_title"><span>Update title</span></label>
            <input class="input" name="title" value="${esc(items[0]?.suggested.title || p.title)}">
          </div>`;
        const titleInput = body.querySelector("[name=title]");
        body.querySelectorAll("[name=cand]").forEach((r) =>
          r.addEventListener("change", () => {
            /** @type {HTMLInputElement} */ (titleInput).value = items[+ /** @type {HTMLInputElement} */ (r).value].suggested.title;
          }),
        );
    
        const save = async () => {
          const sel = body.querySelector("[name=cand]:checked");
          if (!sel) return;
          const c = items[+ /** @type {HTMLInputElement} */ (sel).value];
          const product = {};
          const variants = [];
          if (UPC_LEVEL === "product") product.upc = c.upc;
          else variants.push({ id: p.variants[0].variant_id, upc: c.upc });
          const title = /** @type {HTMLInputElement} */ (titleInput).value.trim();
          if (
            /** @type {HTMLInputElement} */ (body.querySelector("[name=upd_title]")).checked &&
            title &&
            title !== p.title
          ) {
            product.title = title;
          }
          try {
            const res = await withConflicts(resolutions => API.put(
              `/api/products/${encodeURIComponent(p.product_id)}`, 
              { product, variants, resolutions, base: p })
            );
            Modal.close();
            res.dry_run
              ? Toast.warning("Test mode: nothing written")
              : Toast.success("UPC saved to Shopify");
            this._load();
          } catch (e) {
            Toast.error(e.message);
          }
        };
    
        Modal.open({
          title: `Match WebAMI: ${p.title}`,
          body,
          width: "96vw",
          buttons: [
            { label: "Confirm match", cls: "btn-primary", onClick: save },
            { label: "Search WebAMI", onClick: (btn) => {
              btn.disabled = true;
              btn.innerHTML = '<span class="spinner"></span>Searching…';
              this._openMatch(p, true);
            } },
            { label: "Cancel", onClick: Modal.close },
          ],
        });
      }
    
      /** @this {ProductPageMethods} */
      async _delete(p) {
        if (!await Dialog.confirm(
          `Delete "${p.title}" and all its variants from Shopify? This cannot be undone.`,
          { ok: "Delete", danger: true })) return;
        try {
          const res = await delChecked(`/api/products/${encodeURIComponent(p.product_id)}`, p.updated_at);
          Modal.close();
          res.dry_run
            ? Toast.warning("Test mode: nothing written")
            : Toast.success("Product deleted");
          this._load();
        } catch (e) {
          Toast.error(e.message);
        }
      }
}