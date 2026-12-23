import { API } from '../api.js';
import { delChecked, withConflicts } from '../components/conflicts.js';
import { Dialog } from '../components/dialog.js';
import { Modal } from '../components/modal.js';
import { Toast } from '../components/toast.js';
import { Fmt, esc, thumb, truncCell } from '../util.js';
import { detailBody, matchBody, receiptsHtml } from './products_detail_view.js';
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
    
        const body = detailBody(p, vch);
    
        try {
          const { items } = await API.get(`/api/products/${encodeURIComponent(productId)}/receipts`);
          if (items.length) body.insertAdjacentHTML("beforeend", receiptsHtml(items));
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
        const { body, titleInput } = matchBody(p, items);
    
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