import { API } from '../api.js';
import { Toast } from '../components/toast.js';
import { esc } from '../util.js';

export function bindChannels(body, p, isNew) {
  let chs = [], vch = {};
  const chSum = (row) => {
    const n = row.querySelectorAll("[data-ch]:checked").length;
    row.querySelector(".vch summary").textContent = `${n} of ${chs.length} channels`;
  };
  const fillCh = (row) => {
    const vid = row.getAttribute("data-vid");
    const cur = vid ? new Set((vch[vid] || []).map((c) => c.id)) : null;
    row._orig = cur ? [...cur] : null;
    row.querySelector(".vch-list").innerHTML = chs.map((c) => `
      <label class="check-row" style="margin:0 0 6px"><input type="checkbox" data-ch="${esc(c.id)}" ${!cur || cur.has(c.id) ? "checked" : ""}><span>${esc(c.name)}</span></label>`).join("");
    row.querySelectorAll("[data-ch]").forEach((i) => i.addEventListener("change", () => chSum(row)));
    chSum(row);
  };
  Promise.all([
    API.get("/api/products/channels"),
    isNew ? { items: {} } : API.get(`/api/products/${encodeURIComponent(p.product_id)}/variant-channels`),
  ]).then(([a, b]) => {
    chs = a.items;
    vch = b.items;
    body.querySelectorAll("[data-vid]").forEach(fillCh);
  }).catch((e) => Toast.error(e.message));
  return { fill: fillCh, list: () => chs };
}