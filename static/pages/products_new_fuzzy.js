import { API } from '../api.js';
import { debounce, esc } from '../util.js';

export function bindFuzzy(body, cat, cats, used, state) {
  const q = (g, k) => body.querySelector(`[data-g="${g}"][data-k="${k}"]`);
  // move unchanged: fz, ev, hide, KEEP, setPe, useShopify, useWm, hits, drawFz,
  // fz click, body mousedown/focusin, look, title/vendor listeners
  let hits = { items: [], webami: [] };
  const fz = body.querySelector("#fz"), ev = body.querySelector("#ev");
      const hide = () => { /** @type {HTMLDivElement} */ (fz).hidden = true; };
      const KEEP = "#fz, [data-k=title], [data-k=vendor]";
    
      const setPe = (p) => {
        state.pe = p && { product_id: p.product_id, title: p.title };
        body.querySelectorAll('[data-g="p"]').forEach((i) => { /** @type {HTMLInputElement} */ (i).disabled = !!state.pe; });
        ev.innerHTML = p ? `
          <div class="section-label"><span class="badge badge-used">Adding variant to existing product</span>
            Existing variants (${p.variants.length})</div>
          <div class="ev-list">${p.variants.map((v) => `<div class="ev-item"><span>${esc(v.title || "—")}</span>
            <span class="mono muted">${esc(v.upc || "no UPC")}</span><span class="muted">qty ${v.inventory_quantity ?? 0}</span></div>`).join("")
            || '<div class="muted">No variants</div>'}</div>
          <button class="btn btn-ghost btn-sm" data-clr style="margin-top:10px">Choose a different product</button>` : "";
        ev.querySelector("[data-clr]")?.addEventListener("click", () => setPe(null));
      };
    
      const useShopify = (p) => {
        /** @type {HTMLInputElement} */ (q("p", "title")).value = p.title;
        /** @type {HTMLInputElement} */ (q("p", "vendor")).value = p.vendor || "";
        /** @type {HTMLInputElement} */ (q("p", "type")).value = p.type || cat.name;
        if (p.product_type) /** @type {HTMLInputElement} */ (q("p", "product_type")).value = p.product_type;
        const c = cats.find((c) => c.category.split(" > ").pop() === p.category_name);
        if (c) /** @type {HTMLInputElement} */ (q("p", "category")).value = c.category;
        /** @type {HTMLInputElement} */ (q("p", "genres")).value = (p.genres || "").split(",").join(", ");
        setPe(p);
        hide();
      };
    
      const useWm = (w) => {
        state.extra = {};
        ["edition", "color", "attributes", "upc", "release_date", "tracklist", "cost", "price"]
          .forEach((k) => { /** @type {HTMLInputElement} */ (q("v", k)).value = k === "edition" ? "Standard" : ""; });
        for (const [g, d] of [["p", w.prefill.product], ["v", w.prefill.variant]])
          for (const [k, val] of Object.entries(d)) {
            const i = q(g, k);
            if (i) /** @type {HTMLInputElement} */ (i).value = val; else if (g === "v") state.extra[k] = val;
          }
        hide();
      };
    
      const drawFz = () => {
        const row = (badge, cls, attr, i, main, sub) => `<div class="fz-item" data-${attr}="${i}">
          <span class="badge ${cls}">${badge}</span><div class="pair"><span>${main}</span><span class="sub">${sub}</span></div></div>`;
        fz.innerHTML = hits.items.map((p, i) => row("In Shopify", "badge-active", "sh", i,
            `${esc(p.title)} — ${esc(p.vendor || "")}`,
            `${esc(p.type || "")} · ${p.variants.map((v) => esc(v.title || "—")).join(" · ") || "no variants"}`)).join("")
          + hits.webami.map((w, i) => row("WebAMI", "badge-new", "wm", i,
            `${esc(w.title)} — ${esc(w.artist || "")}`,
            `${esc(w.product_type || "")} · <span class="mono">${esc(w.upc)}</span>${w.used_by.length ? " · UPC already in Shopify" : ""}`)).join("");
        /** @type {HTMLDivElement} */ (fz).hidden = !fz.innerHTML;
      };
    
      fz.addEventListener("click", (e) => {
        const t = /** @type {HTMLDivElement} */ (e.target).closest(".fz-item");
        if (!t) return;
        if (used && /** @type {HTMLDivElement} */ (t).dataset.sh != null) return hide();
        /** @type {HTMLDivElement} */ (t).dataset.sh != null ? useShopify(hits.items[+/** @type {HTMLDivElement} */ (t).dataset.sh]) : useWm(hits.webami[+/** @type {HTMLDivElement} */ (t).dataset.wm]);
      });
      body.addEventListener("mousedown", (e) => { if (!(/** @type {HTMLDivElement} */ (e.target).closest(KEEP))) hide(); });
      body.addEventListener("focusin", (e) => { if (!/** @type {HTMLDivElement} */ (e.target).closest(KEEP)) hide(); });
    
      const look = debounce(async () => {
        if (state.pe) return;
        try {
          const p = new URLSearchParams({ title: /** @type {HTMLInputElement} */ (q("p", "title")).value, 
              vendor: /** @type {HTMLInputElement} */ (q("p", "vendor")).value, type: cat.name, used });
          hits = await API.get(`/api/products/fuzzy?${p}`);
          drawFz();
        } catch (_) {}
      }, 350);
      ["title", "vendor"].forEach((k) => {
        /** @type {HTMLInputElement} */ (q("p", k)).addEventListener("input", look);
        /** @type {HTMLInputElement} */ (q("p", k)).addEventListener("focus", () => { if (!state.pe && fz.innerHTML) /** @type {HTMLDivElement} */ (fz).hidden = false; });
      });

}