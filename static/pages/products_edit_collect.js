import { variantTitle } from '../util.js';

export function collectEdit(body, chs) {
  // move unchanged: `changed` then `collect`; return collect's result
      const changed = (root) => {
        const out = {};
        root.querySelectorAll("[name]").forEach((i) => {
          const val = i.value.trim();
          if (val !== i.dataset.orig) out[i.name] = val;
        });
        return out;
      };
  
      const collect = () => {
        const product = changed(body.querySelector("#edit-product"));
        ["tags", "genres"].forEach((k) => {
          if (k in product)
            product[k] = product[k]
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
        });
        const variants = [...body.querySelectorAll("[data-vid]")]
          .map((el) => {
            const r = /** @type {HTMLElement & { _orig?: string[] }} */ (el);
            const f = /** @type {Record<string, any>} */ (changed(r));
            const ids = [...r.querySelectorAll("[data-ch]:checked")]
              .map((c) => /** @type {HTMLElement} */ (c).dataset.ch);
  
            const chg = chs.length > 0 && (
              !r.getAttribute("data-vid") ||
              chs.some((c) => (r._orig || []).includes(c.id) !== ids.includes(c.id))
            );
  
            if (!Object.keys(f).length && !chg) return null;
  
            if ("edition" in f || "color" in f || "attributes" in f) {
              const g = (n) =>
                /** @type {HTMLInputElement} */ (
                  r.querySelector(`[name="${n}"]`)
                ).value.trim();
  
              f.title = variantTitle(g("edition"), g("color"), g("attributes"));
            }
  
            delete f.edition;
            delete f.color;
            delete f.attributes;
  
            if ("inventory_quantity" in f) {
              f.inventory_quantity = parseInt(String(f.inventory_quantity), 10);
            }
            if ("weight" in f) f.weight = parseFloat(String(f.weight));
  
            return {
              id: r.getAttribute("data-vid") ?? "",
              ...f,
              ...(chg ? { channels: ids } : {}),
              ...("inventory_quantity" in f
                ? { inventory_item_id: r.getAttribute("data-iid") ?? "" }
                : {}),
              ...(!r.getAttribute("data-vid") && r.dataset.mid
                ? { media_id: r.dataset.mid }
                : {}),
              ...(!r.getAttribute("data-vid") && r.dataset.barcode
                ? { barcode: r.dataset.barcode }
                : {}),
            };
          })
          .filter(Boolean);
        if (variants.some((v) => !v.id)) {
          product.upc = "";
          product.release_date = "";
        }
        return { product, variants };
      };
      return collect();
}