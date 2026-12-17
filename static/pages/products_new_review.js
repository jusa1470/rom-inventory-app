import { esc, thumb } from '../util.js';

const STATUS = ["ACTIVE", "DRAFT", "ARCHIVED"];
const HEAD = ["Item", "Action", "Title", "Vendor", "Type", "Status", "Edition", "Color", "Attributes",
  "Cost", "Price", "Qty", "Weight", "Release date", ""];

export function initItem(it) {
  it.p ||= { ...(it.prefill?.product || {}) };
  it.v ||= { ...(it.prefill?.variant || {}) };
  it.v.inventory_quantity ??= "0";
  it.acts = it.ve ? [["update", "Update existing variant"], ["skip", "Skip"]]
    : it.pe ? [["variant", `Add variant to "${it.pe.title}"`], ["new", "Create separate product"], ["skip", "Skip"]]
    : [["new", "Create product"], ["skip", "Skip"]];
  it.act ||= it.error ? "skip" : it.acts[0][0];
}

export function reviewSummary(items) {
  const c = (a) => items.filter((x) => x.act === a).length;
  return `${c("new")} new products · ${c("variant")} new variants · ${c("update")} updates · ${c("skip")} skipped`;
}

const inp = (items, i, g, k, w) =>
  `<input class="input" style="height:28px;width:${w}px" data-i="${i}" data-g="${g}" data-k="${k}" value="${esc(items[i][g][k] ?? "")}">`;

const dd = (items, i, g, k, opts) => {
  const v = items[i][g][k] || "";
  return `<select class="input input-sm" data-i="${i}" data-g="${g}" data-k="${k}">${
    [...new Set([v, ...opts])].map((x) => `<option ${x === v ? "selected" : ""}>${esc(x)}</option>`).join("")}</select>`;
};

const errorRow = (it, i) => `<tr><td class="mono">${esc(it.upc)}</td><td colspan="13">${esc(it.error)}</td>
  <td><button class="btn btn-ghost btn-sm" data-rm="${i}">Remove</button></td></tr>`;

function itemRow(items, it, i, o) {
  const v = (k, w) => `<td>${inp(items, i, "v", k, w)}</td>`;
  return `<tr class="${it.ve ? "rv-ex" : it.pe ? "rv-pe" : "rv-new"}">
    <td><div style="display:flex;gap:8px;align-items:center">${thumb(it.image, it.wtitle)}
      <div class="pair"><span>${esc(it.wtitle || "")}</span><span class="sub mono">${esc(it.upc)}</span>
      <span class="badge ${it.ve || it.pe ? "badge-used" : "badge-new"}">${it.ve ? "In Shopify" : it.pe ? "Product in Shopify" : "New"}</span></div></div></td>
    <td><select class="input input-sm" data-act="${i}">${it.acts.map(([a, l]) =>
      `<option value="${a}" ${a === it.act ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></td>
    <td>${inp(items, i, "p", "title", 220)}</td><td>${inp(items, i, "p", "vendor", 150)}</td>
    <td>${dd(items, i, "p", "type", o.type)}</td><td>${dd(items, i, "p", "status", STATUS)}</td>
    ${v("edition", 130)}${v("color", 130)}${v("attributes", 130)}
    ${v("cost", 70)}${v("price", 70)}${v("inventory_quantity", 60)}${v("weight", 70)}${v("release_date", 100)}
    <td><button class="btn btn-ghost btn-sm" data-rm="${i}">Remove</button></td></tr>`;
}

export function reviewTable(items, o) {
  const rows = items.length
    ? items.map((it, i) => (it.error ? errorRow(it, i) : itemRow(items, it, i, o))).join("")
    : '<tr><td colspan="15" class="empty-cell">Nothing to review</td></tr>';
  return `<div class="muted" id="rv-s" style="margin-bottom:8px"></div>
    <div class="table-wrap modal-fit"><table class="variants-table">
    <thead><tr>${HEAD.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>`;
}