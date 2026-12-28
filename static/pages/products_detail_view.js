import { Fmt, esc, thumb, truncCell } from '../util.js';
import { listText } from './products_utils.js';

export function detailBody(p, vch) { 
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
                <th>Channels</th><th>Weight</th><th>Release date</th><th>Variant tags</th><th>Description</th><th>Tracklist</th>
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
                    <td><div style="white-space:pre-line;max-height:80px;overflow:auto">${esc(v.tracklist || "—")}</div></td>
                  </tr>`,
            )
            .join("")}
              </tbody>
            </table>
          </div>`;
    return body;
}
export function receiptsHtml(items) { /* move unchanged: the receipts insertAdjacentHTML template */ 
    return `
    <div class="section-label">Receipts (${items.length})</div>
    <div class="table-wrap"><table class="variants-table">
        <thead><tr><th>Date</th><th>Order</th><th>UPC</th><th class="num">Qty</th><th></th></tr></thead>
        <tbody>${items.map((r) => `<tr>
        <td>${Fmt.datetime(r.created_at)}</td><td class="mono">${esc(r.number)}</td>
        <td class="mono">${esc(r.upc)}</td><td class="num">${r.qty}</td>
        <td>${r.reversed_at ? '<span class="badge badge-draft">Undone</span>' : ""}</td></tr>`).join("")}
        </tbody></table></div>`;
}
export function matchBody(p, items) { /* move unchanged: _openMatch body.innerHTML + radio→title listener; return { body, titleInput } */ 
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
    return { body, titleInput };
}