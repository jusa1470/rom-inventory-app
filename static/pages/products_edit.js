import { API } from '../api.js';
import { Dialog } from '../components/dialog.js';
import { Modal } from '../components/modal.js';
import { Toast } from '../components/toast.js';
import { esc } from '../util.js';
import { buildForm } from './products_edit_form.js';
import { bindChannels } from './products_edit_channels.js';
import { collectEdit } from './products_edit_collect.js';
import { bindRules } from './products_edit_rules.js';
import { apply, applyPrefill, applyRaw, localFill } from './products_edit_fill.js';
import { delChecked, withConflicts } from '../components/conflicts.js';

/** @typedef {import("./products_types.js").ProductPageMethods} ProductPageMethods */

const emptyProduct = () => ({
  title: "", vendor: "", product_type: "", handle: "", category_name: "", type: "",
  upc: "", release_date: "", genres: "", tags: "", status: "ACTIVE", variants: [], images: [],
});

export class EditProduct {
  /** @this {ProductPageMethods} */
  async _openEdit(p, prefill, onSaved) {
    try { this._opts ||= await API.get("/api/products/new-options"); }
    catch (e) { return Toast.error(e.message); }
    const isNew = !p;
    p = p || emptyProduct();
    const cats = this._opts.categories;
    const { body, vblock, needNew } = buildForm(p, this._opts, isNew);
    const channels = bindChannels(body, p, isNew);
    body.querySelector("#addv").addEventListener("click", () => {
      body.querySelector("#variants").insertAdjacentHTML("beforeend", vblock({}));
      if (channels.list().length) channels.fill([...body.querySelectorAll("[data-vid]")].pop());
    });
    const applyOpts = bindRules(body, cats, isNew);
    const ctx = { body, p, cats, isNew, needNew, vblock, onSaved, channels, applyOpts };
    ctx.openSelf = () => Modal.open({
      title: isNew ? "New product" : `Edit: ${p.title}`,
      body,
      width: "96vw",
      buttons: [
        { label: "Save", cls: "btn-primary", onClick: (btn) => this._saveEdit(ctx, btn) },
        ...(onSaved ? [{ label: "Skip", onClick: onSaved }] : []),
        { label: "Cancel", onClick: Modal.close },
      ],
    });
    body.addEventListener("click", async (e) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      const d = /** @type {HTMLElement | null} */ (target.closest("[data-delv]"));
      if (!d || !await Dialog.confirm(
        "Delete this variant? This cannot be undone.",
        { danger: true }
      )) return;
      try {
        const res = await delChecked(`/api/products/${encodeURIComponent(p.product_id)}/variants/${encodeURIComponent(d.dataset.delv)}`, p.updated_at);
        if (res.dry_run) return Toast.warning("Test mode: nothing written");
        d.closest("[data-vid]").remove();
        Toast.success("Variant deleted");
        this._load();
      } catch (err) {
        Toast.error(err.message);
      }
    });
    body.addEventListener("click", (e) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      const b = target.closest("[data-af]");
      if (b) this._autofill(ctx, b.closest("[data-vid]"));
    });
    if (prefill) applyPrefill(ctx, prefill);
    ctx.openSelf();
  }

  /** @this {ProductPageMethods} */
  async _saveEdit(ctx, btn) {
    const { body, p, isNew, onSaved, channels } = ctx;
    const { product, variants } = collectEdit(body, channels.list());
    if (!Object.keys(product).length && !variants.length)
      return Modal.close();
    const label = btn.textContent;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>Saving…';
    try {
      const res = await withConflicts(resolutions => isNew 
        ? API.post('/api/products', { product, variants, resolutions }) 
        : API.put(`/api/products/${encodeURIComponent(p.product_id)}`, { product, variants, resolutions, base: p }))
      if (!res) { btn.disabled = false; btn.textContent = label; return; }
      Modal.close();
      res.dry_run ? Toast.warning('Test mode: nothing written') : Toast.success('Saved to Shopify');
      this._load();
      if (onSaved) onSaved();
    } catch (e) {
      if (/already in use/i.test(e.message) && product.handle && !isNew) {
        try {
          const { product: ex } = await API.get(
            `/api/products/by-handle/${encodeURIComponent(product.handle)}`);
          if (ex && ex.product_id !== p.product_id) {
            return this._handleConflict(p, product, variants, ex);
          }
        } catch (e2) {
          Toast.error(e2.message);
          btn.disabled = false;
          btn.textContent = label;
          return;
        }
      }
      Toast.error(e.message);
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  /** @this {ProductPageMethods} */
  async _choose(ctx, c, row) {
    const { body, p, channels } = ctx;
    apply(ctx, () => applyRaw(ctx, c, row));
    const u = (c.used_by || []).find((x) => x.product_id !== p.product_id);
    if (!u) return;
    let ex;
    try { ex = await API.get(`/api/products/${encodeURIComponent(u.product_id)}`); }
    catch (e) { return Toast.error(e.message); }
    const { product, variants } = collectEdit(body, channels.list());
    this._handleConflict(p, product, variants, ex, {
      msg: `UPC ${c.upc} is already on "${ex.title}". Is this the same product?`,
      onNo: ctx.openSelf, onCancel: ctx.openSelf });
  }

  /** @this {ProductPageMethods} */
  async _autofill(ctx, row) {
    const { p, isNew } = ctx;
    const box = row.querySelector(".af-pick");
    const btn = row.querySelector("[data-af]");
    if (btn.disabled) return;
    box.innerHTML = "";
    let items = [], genres = "", parts = null;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>Autofilling…';
    try {
      if (!isNew) {
        const vid = row.getAttribute("data-vid");
        try {
          const up = (row.querySelector('[name="upc"]')?.value || "").trim();
          const qs = new URLSearchParams();
          if (vid) qs.set("variant_id", vid);
          if (up) qs.set("upc", up);
          ({ items, genres = "", parts = null } = await API.get(
            `/api/products/${encodeURIComponent(p.product_id)}/webami-suggestions?${qs}`));
        } catch (e) { Toast.error(e.message); }
      }
    } finally {
      btn.disabled = false;
      btn.textContent = "Autofill";
    }
    if (!items.length) return apply(ctx, () => localFill(ctx, row, genres, parts));
    const ok = items.filter((c) => c.artist_match);
    const strong = ok.filter((c) => c.upc_match);
    const auto = items.length === 1 && ok.length ? ok[0] : strong.length === 1 ? strong[0] : null;
    if (auto) return this._choose(ctx, auto, row);
    const vt = (c) => [c.suggested?.edition, c.suggested?.color, c.suggested?.attributes]
      .filter((x) => x && x !== "None").join(" | ");
      const old = !row.getAttribute("data-vid") ? p.variants[0] : null;
      const cur = old
        ? ` · Existing: cost ${old.cost != null ? "$" + parseFloat(old.cost).toFixed(2) : "—"}, price ${old.price != null ? "$" + parseFloat(old.price).toFixed(2) : "—"}`
        : "";
      box.innerHTML = `<div class="muted" style="margin:6px 0">Multiple matches, click one to autofill${esc(cur)}:</div>
      <div class="ev-list">${items.map((c, i) => `
      <div class="ev-item" data-pick="${i}" style="cursor:pointer">
        <span>${esc(c.title)} — ${esc(c.artist || "")}</span>
        <span>${esc(vt(c) || "—")}</span>
        <span class="muted">${esc(c.product_type || "")}${c.price != null ? " · $" + c.price.toFixed(2) : ""}</span>
        <span class="mono muted">${esc(c.upc)}</span>
        ${c.upc_match ? '<span class="badge badge-new">UPC match</span>' : ""}
        ${c.artist_match ? "" : '<span class="badge badge-error">Artist differs</span>'}
        ${c.used_by && c.used_by.length ? '<span class="badge badge-used">UPC on other variant</span>' : ""}
      </div>`).join("")}</div>`;
    box.onclick = (e) => {
      const t = e.target.closest("[data-pick]");
      if (!t) return;
      box.innerHTML = "";
      this._choose(ctx, items[+t.dataset.pick], row);
    };
  }
}