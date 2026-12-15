import { API } from '../api.js';
import { withConflicts } from '../components/conflicts.js';
import { Modal } from '../components/modal.js';
import { Toast } from '../components/toast.js';
import { esc, sellPrice, thumb, variantTitle } from '../util.js';
import { manualForm } from './products_new_form.js';
import { bindFuzzy } from './products_new_fuzzy.js';
import { makeHandle } from './products_utils.js';

/** @typedef {import("./products_types.js").ProductPageMethods} ProductPageMethods */

export class NewProduct {
    /** @type {{ categories: any[], product_type: any[], type: any[] }} */
    _opts;

    /** @type {() => Promise<void>} */
    _load;

  async _openNew() {
    try { this._opts ||= await API.get("/api/products/new-options"); }
    catch (e) {
        return Toast.error(
          e instanceof Error ? e.message : String(e)
        );
      }
    const cats = this._opts.categories;
    const body = document.createElement("div");
    body.innerHTML = `<div class="input-group"><label class="input-label">Product type</label>
      <select class="input" name="cat"><option value="">Select…</option>
      ${cats.map((c, i) => `<option value="${i}">${esc(c.name)}</option>`).join("")}</select></div>`;
    Modal.open({ title: "New product", body, width: "480px", buttons: [
      { label: "Next", cls: "btn-primary", onClick: () => {
        const c = cats[/** @type {HTMLSelectElement} */ (body.querySelector("[name=cat]")).value];
        if (!c) return Toast.error("Select a type");
        if (!c.media) return Toast.info("Not supported yet");
        this._openCondition(c);
      } },
      { label: "Cancel", onClick: Modal.close },
    ] });
  }

  _openCondition(cat) {
      const body = document.createElement("div");
      body.innerHTML = `<div class="muted">${esc(cat.name)}</div>`;
      Modal.open({ title: "New or used?", body, width: "420px", buttons: [
        { label: "New", cls: "btn-primary", onClick: () => this._openUpc(cat) },
        { label: "Used", cls: "btn-primary", onClick: () => this._openManual(cat, true) },
        { label: "Back", onClick: () => this._openNew() },
        { label: "Cancel", onClick: Modal.close },
      ] });
    }
    
    _openUpc(cat) {
      const body = document.createElement("div");
      body.innerHTML = `<div class="input-group"><label class="input-label">UPC(s)</label>
        <textarea class="input scope-box" name="upc" placeholder="One or more, comma/line separated"></textarea></div>
        <div id="n-st" class="muted" style="margin-top:8px"></div>`;
      const go = async (btn) => {
        const upcs = [...new Set((/** @type {HTMLTextAreaElement} */ (body.querySelector("[name=upc]"))).value.split(/[,\s]+/).filter(Boolean))];
        if (!upcs.length) return Toast.error("UPC required");
        btn.disabled = true;
        const st = body.querySelector("#n-st"), items = [];
        for (const [i, u] of upcs.entries()) {
          st.innerHTML = `<span class="spinner"></span>Looking up ${i + 1} of ${upcs.length}…`;
          try {
            const r = await API.get(`/api/products/by-upc/${encodeURIComponent(u)}`);
            items.push({ upc: u, ve: r.variant_exists, pe: r.product_exists, prefill: r.prefill,
                         image: r.image_url, wtitle: r.webami_title });
          } catch (e) { items.push({ upc: u, error: e.message }); }
        }
        this._openReview(cat, items);
      };
      Modal.open({ title: `New ${cat.name}`, body, width: "560px", buttons: [
        { label: "Look up", cls: "btn-primary", onClick: go },
        { label: "Manual entry", onClick: () => this._openManual(cat, false) },
        { label: "Back", onClick: () => this._openCondition(cat) },
        { label: "Cancel", onClick: Modal.close },
      ] });
    }

    _openManual(cat, used) {
      const o = this._opts, cats = o.categories;
      const body = manualForm(o, cat, used);
      const state = { pe: null, extra: {} };
      const q = (g, k) => body.querySelector(`[data-g="${g}"][data-k="${k}"]`);
      bindFuzzy(body, cat, cats, used, state);
      // move unchanged: q("p","type") change listener, q("v","cost") input listener
      Modal.open({ title: `${used ? "Used" : "New"} ${cat.name} — manual`, body, width: "96vw", buttons: [
        { label: "Add to review", cls: "btn-primary", onClick: () => {
          // move unchanged, with: pe -> state.pe ; ...extra -> ...state.extra
        } },
        { label: "Back", onClick: () => (used ? this._openCondition(cat) : this._openUpc(cat)) },
        { label: "Cancel", onClick: Modal.close },
      ] });
    }

    _openReview(cat, items) {
        const o = this._opts;
      items.forEach((it) => {
        it.p ||= { ...(it.prefill?.product || {}) };
        it.v ||= { ...(it.prefill?.variant || {}) };
        it.v.inventory_quantity ??= "0";
        it.acts = it.ve ? [["update", "Update existing variant"], ["skip", "Skip"]]
          : it.pe ? [["variant", `Add variant to "${it.pe.title}"`], ["new", "Create separate product"], ["skip", "Skip"]]
          : [["new", "Create product"], ["skip", "Skip"]];
        it.act ||= it.error ? "skip" : it.acts[0][0];
      });
      const body = document.createElement("div");
      const inp = (i, g, k, w) => `<input class="input" style="height:28px;width:${w}px" data-i="${i}" data-g="${g}" data-k="${k}" value="${esc(items[i][g][k] ?? "")}">`;
      const dd = (i, g, k, opts) => { const v = items[i][g][k] || "";
        return `<select class="input" style="height:28px" data-i="${i}" data-g="${g}" data-k="${k}">${[...new Set([v, ...opts])].map((x) => `<option ${x === v ? "selected" : ""}>${esc(x)}</option>`).join("")}</select>`; };
      const draw = () => {
        body.innerHTML = `<div class="muted" id="rv-s" style="margin-bottom:8px"></div>
          <div class="table-wrap modal-fit"><table class="variants-table">
          <thead><tr><th>Item</th><th>Action</th><th>Title</th><th>Vendor</th><th>Type</th><th>Status</th>
          <th>Edition</th><th>Color</th><th>Attributes</th><th>Cost</th><th>Price</th><th>Qty</th><th>Weight</th><th>Release date</th><th></th></tr></thead>
          <tbody>${items.length ? items.map((it, i) => it.error
            ? `<tr><td class="mono">${esc(it.upc)}</td><td colspan="13">${esc(it.error)}</td><td><button class="btn btn-ghost btn-sm" data-rm="${i}">Remove</button></td></tr>`
            : `<tr class="${it.ve ? "rv-ex" : it.pe ? "rv-pe" : "rv-new"}">
            <td><div style="display:flex;gap:8px;align-items:center">${thumb(it.image, it.wtitle)}
              <div class="pair"><span>${esc(it.wtitle || "")}</span><span class="sub mono">${esc(it.upc)}</span>
              <span class="badge ${it.ve || it.pe ? "badge-used" : "badge-new"}">${it.ve ? "In Shopify" : it.pe ? "Product in Shopify" : "New"}</span></div></div></td>
            <td><select class="input" style="height:28px" data-act="${i}">${it.acts.map(([v, l]) => `<option value="${v}" ${v === it.act ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></td>
            <td>${inp(i, "p", "title", 220)}</td><td>${inp(i, "p", "vendor", 150)}</td>
            <td>${dd(i, "p", "type", o.type)}</td><td>${dd(i, "p", "status", ["ACTIVE", "DRAFT", "ARCHIVED"])}</td>
            <td>${inp(i, "v", "edition", 130)}</td><td>${inp(i, "v", "color", 130)}</td><td>${inp(i, "v", "attributes", 130)}</td>
            <td>${inp(i, "v", "cost", 70)}</td><td>${inp(i, "v", "price", 70)}</td><td>${inp(i, "v", "inventory_quantity", 60)}</td>
            <td>${inp(i, "v", "weight", 70)}</td><td>${inp(i, "v", "release_date", 100)}</td>
            <td><button class="btn btn-ghost btn-sm" data-rm="${i}">Remove</button></td></tr>`).join("")
            : '<tr><td colspan="15" class="empty-cell">Nothing to review</td></tr>'}</tbody></table></div>`;
        sum();
      };
      const sum = () => {
        const c = (a) => items.filter((x) => x.act === a).length;
        body.querySelector("#rv-s").textContent = `${c("new")} new products · ${c("variant")} new variants · ${c("update")} updates · ${c("skip")} skipped`;
      };
      body.addEventListener("input", (e) => {
        const d = /** @type {HTMLInputElement} */ (e.target).dataset;
        if (!d.k) return;
        items[+d.i][d.g][d.k] = /** @type {HTMLInputElement} */ (e.target).value;
        if (d.k === "cost" && parseFloat(/** @type {HTMLInputElement} */ (e.target).value) > 0) {
          const p = sellPrice(parseFloat(/** @type {HTMLInputElement} */ (e.target).value));
          items[+d.i].v.price = p;
          /** @type {HTMLInputElement} */ (body.querySelector(`[data-i="${d.i}"][data-k="price"]`)).value = p;
        }
      });
      body.addEventListener("change", (e) => {
        const d = /** @type {HTMLInputElement} */ (e.target).dataset;
        if (d.k) items[+d.i][d.g][d.k] = /** @type {HTMLInputElement} */ (e.target).value;
        if (d.act != null) { items[+d.act].act = /** @type {HTMLInputElement} */ (e.target).value; sum(); }
      });
      body.addEventListener("click", (e) => {
        const b = /** @type {HTMLInputElement} */ (e.target).closest("[data-rm]");
        if (b) { items.splice(+/** @type {HTMLInputElement} */ (b).dataset.rm, 1); draw(); }
      });
      draw();
      Modal.open({ title: "Review", body, width: "98vw", buttons: [
        { label: "Create / save all", cls: "btn-primary", onClick: (btn) => this._createAll(items, btn) },
        { label: "Back", onClick: () => this._openUpc(cat) },
        { label: "Cancel", onClick: Modal.close },
      ] });
    }
    
    _variantPayload(v, used) {
      const o = { title: used ? "Default Title" : variantTitle(v.edition, v.color, v.attributes) };
      for (const k of ["upc", "description", "release_date", "price", "cost", "image_url"]) if (v[k]) o[k] = v[k];
      if (v.inventory_quantity !== "" && v.inventory_quantity != null) o.inventory_quantity = parseInt(v.inventory_quantity, 10) || 0;
      if (v.weight) o.weight = parseFloat(v.weight);
      return o;
    }
    
    _productPayload(p) {
      const o = { status: "ACTIVE", ...p };
      for (const k of ["tags", "genres"]) if (typeof o[k] === "string") o[k] = o[k].split(",").map((s) => s.trim()).filter(Boolean);
      o.handle ||= makeHandle(o.vendor, o.title, o.type || o.product_type);
      return o;
    }
    
    async _createAll(items, btn) {
      btn.disabled = true;
      let ok = 0;
      const errs = [];
      for (const it of items) {
        if (it.act === "skip" || it.error) continue;
        btn.innerHTML = `<span class="spinner"></span>${ok + errs.length + 1}…`;
        const v = this._variantPayload(it.v, it.used);
        try {
          let r;
          if (it.act === "update") {
            delete v.inventory_quantity;
            r = await withConflicts(resolutions => API.put(
              `/api/products/${encodeURIComponent(it.pe.product_id)}`, 
              { product: {}, variants: [{ id: it.ve.variant_id, ...v }], resolutions, base: it.pe })
            );
          } else if (it.act === "variant") {
            r = await withConflicts(resolutions => API.put(
              `/api/products/${encodeURIComponent(it.pe.product_id)}`, 
              { product: {}, variants: [v], resolutions, base: it.pe })
            );
          } else {
            r = await withConflicts(resolutions => API.post(
              "/api/products", 
              { product: this._productPayload(it.p), variants: [v], resolutions })
            );
          }
          if (r.dry_run) { Modal.close(); return Toast.warning("Test mode: nothing written"); }
          ok++;
        } catch (e) { errs.push(`${it.upc || it.p.title}: ${e.message}`); }
      }
      Modal.close();
      errs.length ? Toast.warning(`Saved ${ok}; ${errs.length} failed: ${errs[0]}`) : Toast.success(`Saved ${ok}`);
      this._load();
    }
}