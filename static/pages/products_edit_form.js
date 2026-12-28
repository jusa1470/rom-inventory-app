import { esc, splitVariantTitle } from '../util.js';
import { listText, toLb } from './products_utils.js';

export function buildForm(p, o, isNew) {
  const cats = o.categories;
  const lbs = (v) => toLb(v.weight, v.weight_unit) ?? "";
  const inp = (name, label, val) => {
    const s = String(val ?? "");
    return `
        <div class="input-group">
          <label class="input-label">${label}</label>
          ${name === "tracklist"
            ? `<textarea class="input tracks" name="${name}" data-orig="${esc(s.trim())}">${esc(s)}</textarea>`
            : `<input class="input" name="${name}" value="${esc(s)}" data-orig="${esc(s.trim())}">`}
        </div>`;
  };
  const sel = (name, label, val, arr) => `
        <div class="input-group">
          <label class="input-label">${label}</label>
          <select class="input" name="${name}" data-orig="${esc(String(val ?? "").trim())}">
            ${[...new Set(["", val || "", ...arr])]
              .map((x) => `<option ${x === (val || "") ? "selected" : ""}>${esc(x)}</option>`).join("")}
          </select>
        </div>`;
  const SEL = {
    category: cats.map((c) => c.category.split(" > ").pop()),
    product_type: o.product_type,
    type: o.type,
  };
  const PF = [
    ["title", "Title", p.title],
    ["vendor", "Vendor", p.vendor],
    ["product_type", "Product type", p.product_type],
    ["handle", "Handle", p.handle],
    ["category", "Category (name)", (p.category_name || "").split(" > ").pop()
      || cats.find((c) => c.category_id === p.category_id)?.category.split(" > ").pop() || ""],
    ["type", "Type", p.type],
    ["upc", "UPC", p.upc],
    ["release_date", "Release date", p.release_date],
    ["genres", "Genres (comma separated)", listText(p.genres)],
    ["tags", "Tags (comma separated)", listText(p.tags)],
  ];
  const VF = (v) => [
    ...(() => {
      const { e, c, a } = splitVariantTitle(v.title);
      return [
        ["edition", "Edition", e],
        ["color", "Color", c],
        ["attributes", "Attributes", a],
      ];
    })(),
    ["upc", "UPC", v.upc],
    ["image_url", "Image URL", v.variant_id ? "" : v.image_url],
    ["description", "Description", v.description],
    ["release_date", "Release date", v.release_date],
    ["tracklist", "Tracklist", v.tracklist],
    ["variant_tags", "Variant tags", v.variant_tags],
    ["price", "Price", v.price],
    ["cost", "Cost", v.cost],
    ["inventory_quantity", "Qty", v.inventory_quantity],
    ["weight", "Weight (lbs)", lbs(v)],
  ];

  const needNew = p.variants.every(
    (v) => !v.title || v.title === "Default Title",
  );
  const vblock = (v) => `
      <div class="form-grid" data-vid="${esc(v.variant_id)}" data-iid="${esc(v.inventory_item_id)}" data-mid="${esc(v.media_id)}" data-barcode="${esc(v.barcode)}"
           style="margin-bottom:16px">
        <div style="grid-column:1/-1;display:flex;align-items:center;gap:8px">
          <span class="muted mono" style="font-size:11px;opacity:.6">Variant ${esc(v.variant_id || "new")}</span>
          <button type="button" class="btn btn-ghost btn-sm" data-af>Autofill</button></div>
        <div class="af-pick" style="grid-column:1/-1"></div>
        ${VF(v).map((f) => {
          const h = inp(...f);
          return ["edition", "color", "attributes"].includes(f[0])
            ? h.replace('<div class="input-group">', '<div class="input-group" data-opt>') : h;
        }).join("")}
        <details class="vch" style="grid-column:1/-1"><summary class="input" style="display:flex;align-items:center;cursor:pointer">Channels…</summary>
          <div class="vch-list" style="padding:8px 0"></div></details>
        ${v.variant_id ? `<button type="button" class="btn btn-danger btn-sm" data-delv="${esc(v.variant_id)}">Delete variant</button>` : ""}
      </div>`;

  const body = document.createElement("div");
  body.innerHTML = `
      ${isNew ? "" : `<div class="muted mono" style="font-size:11px;opacity:.6;margin-bottom:8px">Product ${esc(p.product_id)}</div>`}
      <div class="form-grid" id="edit-product">
        ${PF.map((f) => (SEL[f[0]] ? sel(...f, SEL[f[0]]) : inp(...f))).join("")}
        <div class="input-group">
          <label class="input-label">Status</label>
          <select class="input" name="status" data-orig="${esc(p.status)}">
            ${["ACTIVE", "DRAFT", "ARCHIVED"]
              .map((s) => `<option ${s === p.status ? "selected" : ""}>${s}</option>`)
              .join("")}
          </select>
        </div>
      </div>
      <div class="section-label" id="vhead"><span class="vlabel">Variants</span>
        <button type="button" class="btn btn-ghost btn-sm" id="addv">Add variant</button></div>
      <div id="variants">${(needNew ? [{}] : p.variants).map(vblock).join("")}</div>`;

  return { body, vblock, needNew };
}