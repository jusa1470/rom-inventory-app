import { esc } from '../util.js';

export function manualForm(o, cat, used) {
  const cats = o.categories;
  const opts = (arr, v) => [...new Set([v || "", ...arr])]
  .map((x) => `<option ${x === v ? "selected" : ""}>${esc(x)}</option>`).join("");
const f = (g, k, l, v = "") => `<div class="input-group"><label class="input-label">${l}</label>
  <input class="input" data-g="${g}" data-k="${k}" value="${esc(v)}"></div>`;
const s = (g, k, l, arr, v = "") => `<div class="input-group"><label class="input-label">${l}</label>
  <select class="input" data-g="${g}" data-k="${k}">${opts(arr, v)}</select></div>`;
const body = document.createElement("div");
body.innerHTML = `
  <div class="card nm-card">
    <div class="section-label" style="margin-top:0">Product</div>
    <div class="fz-anchor">
      <div class="form-grid">${f("p", "title", "Title")}${f("p", "vendor", "Vendor / artist")}</div>
      <div id="fz" class="fz-drop" hidden></div>
    </div>
    <div class="form-grid">
      ${s("p", "type", "Type", o.type, cat.name)}
      ${s("p", "product_type", "Product type", o.product_type, used && cat.media ? "Used" : cat.product_type)}
      ${s("p", "category", "Category", cats.map((c) => c.category), cat.category)}
      ${s("p", "status", "Status", ["ACTIVE", "DRAFT", "ARCHIVED"], "ACTIVE")}
      ${f("p", "genres", "Genres (comma separated)")}
    </div>
    <div id="ev"></div>
  </div>
  <div class="card nm-card">
    <div class="section-label" style="margin-top:0">Variant</div>
    <div class="form-grid" ${used ? 'style="display:none"' : ""}>${f("v", "edition", "Edition", "Standard")}${f("v", "color", "Color")}${f("v", "attributes", "Attributes")}</div>
    <div class="section-label">Identifiers</div>
    <div class="form-grid">${f("v", "upc", "UPC")}${f("v", "release_date", "Release date")}</div>
    <div class="input-group"><label class="input-label">Tracklist</label><textarea class="input tracks" data-g="v" data-k="tracklist"></textarea></div>
    <div class="section-label">Pricing &amp; stock</div>
    <div class="form-grid">${f("v", "cost", "Cost")}${f("v", "price", "Price")}${f("v", "inventory_quantity", "Qty", "0")}${f("v", "weight", "Weight (lbs)")}</div>
  </div>`;
  return body;
}