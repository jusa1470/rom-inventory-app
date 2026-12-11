import { Toast } from '../components/toast.js';
import { sellPrice } from '../util.js';
import { makeHandle, toLb } from './products_utils.js';

export function apply(ctx, fn) {
  const { body, applyOpts } = ctx;
  
  const apply = (fn) => {
    const els = /** @type {HTMLInputElement[]} */ (
      [...body.querySelectorAll("[name]")]
    );
    const before = els.map((i) => i.value);
  
    fn();
  
    let n = 0;
    els.forEach((i, k) => {
      if (i.value !== before[k]) {
        n++;
        i.style.outline = "2px solid var(--orange)";
        if (!i.title.startsWith("was: ")) {
          i.title = `was: ${before[k] || "(empty)"}`;
        }
      }
    });
  
    Toast.info(`Autofill changed ${n} field${n === 1 ? "" : "s"}`);
    applyOpts();
  };
}

export function applyRaw(ctx, c, row) {
  const { body, p, cats } = ctx;

    const applyRaw = (c, row) => {
      const s = c.suggested;
    
      const field = (root, name) =>
        /** @type {HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null} */ (
          root.querySelector(`[name="${name}"]`)
        );
    
      const set = (n, val) => {
        const i = field(row, n);
        if (i && val != null && val !== "" && val !== "None") i.value = val;
      };
    
      set("edition", s.edition);
      set("color", s.color);
      set("attributes", s.attributes);
      set("upc", c.upc || p.upc);
      set("description", c.description);
      set("release_date", c.release_date);
      set("image_url", c.image_url);
    
      if (!row.getAttribute("data-vid")) {
        const old = p.variants[0];
    
        if (old) {
          set("inventory_quantity", old.inventory_quantity);
          set("price", old.price);
          set("cost", old.cost);
        }
    
        row.dataset.mid = old?.media_id || p.images?.[0]?.media_id || "";
        row.dataset.barcode = old?.barcode || "";
      }
    
      set("weight", toLb(c.weight, c.weight_unit) ?? 0);
    
      const editForm = body.querySelector("#edit-product");
      if (!editForm) return;
    
      const pf = (n) => field(editForm, n);
    
      const title = pf("title");
      if (s.title && title) title.value = s.title;
    
      if (!row.getAttribute("data-vid")) {
        const upc = pf("upc");
        if (upc) upc.value = "";
      }
    
      const art = c.canon_artist;
      const vendor = pf("vendor");
      if (art && vendor) vendor.value = art;
    
      const genres = pf("genres");
      if (c.genres && genres && !genres.value.trim()) {
        genres.value = c.genres.split(",").join(", ");
      }
    
      const df = c.defaults || {};
    
      const type = pf("type");
      if (df.type && type && !type.value.trim()) {
        type.value = df.type;
      }
    
      const productType = pf("product_type");
      if (df.product_type && productType) {
        productType.value = df.product_type;
      }
    
      const setCat = (name) => {
        const sel = /** @type {HTMLSelectElement | null} */ (pf("category"));
        const n = String(name || "").split(" > ").pop();
    
        if (!sel || !n) return;
    
        if (![...sel.options].some((o) => o.value === n)) {
          sel.add(new Option(n, n));
        }
    
        sel.value = n;
      };
    
      if (df.category) setCat(df.category);
    
      const category = pf("category");
      if (category && !category.value) {
        const k = cats.find((x) =>
          x.name === type?.value ||
          x.product_type === productType?.value
        );
    
        if (k) setCat(k.category);
      }
    
      const tags = pf("tags");
      if (df.tags && tags && !tags.value.trim()) {
        tags.value = df.tags;
      }
    
      const handle = pf("handle");
      if (handle) {
        const h = makeHandle(
          vendor?.value || "",
          title?.value || "",
          type?.value || productType?.value || ""
        );
    
        if (h) handle.value = h;
      }
    
      if (c.price != null && !row.getAttribute("data-vid")) {
        const cost = field(row, "cost");
        const price = field(row, "price");
    
        if (cost && !cost.value.trim()) {
          set("cost", c.price.toFixed(2));
        }
    
        if (price && !price.value.trim()) {
          set("price", sellPrice(c.price));
        }
      }
    };
}

export function localFill(ctx, row) {
  const { body, p, cats } = ctx;

    const localFill = (row) => {
      const pr = body.querySelector("#edit-product");
      if (!pr) return;
    
      const field = (root, name) =>
        /** @type {HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null} */ (
          root.querySelector(`[name="${name}"]`)
        );
    
      const pf = (n) => field(pr, n);
    
      const set = (r, n, val) => {
        const i = field(r, n);
        if (i && !i.value.trim() && val) i.value = String(val);
      };
    
      const type = pf("type");
      const productType = pf("product_type");
      const title = pf("title");
      const category = /** @type {HTMLSelectElement | null} */ (pf("category"));
    
      const c = cats.find((x) =>
        x.name === type?.value ||
        x.product_type === productType?.value
      );
    
      if (c) {
        set(pr, "type", c.name);
        set(pr, "product_type", c.product_type);
    
        const used = /- u$/i.test(title?.value.trim() || "");
    
        if (c.media) {
          set(pr, "tags", `${used ? "Used" : "New"}, ${c.name}`);
        }
    
        const n = c.category.split(" > ").pop();
    
        if (category && !category.value && n) {
          if (![...category.options].some((o) => o.value === n)) {
            category.add(new Option(n, n));
          }
          category.value = n;
        }
      }
    
      set(row, "edition", "Standard");
      set(row, "upc", p.upc);
      set(row, "release_date", p.release_date);
    
      if (!row.getAttribute("data-vid")) {
        const old = p.variants[0];
    
        if (old) {
          set(row, "inventory_quantity", old.inventory_quantity);
          set(row, "price", old.price);
          set(row, "cost", old.cost);
    
          row.dataset.mid = old.media_id || p.images?.[0]?.media_id || "";
          row.dataset.barcode = old.barcode || "";
        }
      }
    
      const costField = field(row, "cost");
      const cost = parseFloat(costField?.value || "");
    
      if (cost > 0) {
        set(row, "price", sellPrice(cost));
      }
    
      const vendor = pf("vendor");
      const handle = pf("handle");
    
      const h = makeHandle(
        vendor?.value || "",
        title?.value || "",
        type?.value || productType?.value || ""
      );
    
      if (h && handle) {
        handle.value = h;
      }
    };
}

export function applyPrefill(ctx, prefill) {
  const { body, isNew, needNew, vblock } = ctx;
  const title = () => body.querySelector('#edit-product [name="title"]');
  // move the `if (prefill) {...}` inner body unchanged; pf2("title") -> title()
      if (prefill) {
        let row = prefill.variantId
        ? /** @type {HTMLElement[]} */ (
            [...body.querySelectorAll("[data-vid]")]
          ).find((r) => r.dataset.vid === prefill.variantId) ?? null
        : null;
      
        if (!row) {
          if (!isNew && !needNew) {
            body.querySelector("#variants")?.insertAdjacentHTML("beforeend", vblock({}));
          }
        
          row = /** @type {HTMLElement[]} */ (
            [...body.querySelectorAll("[data-vid]")]
          ).pop() ?? null;
        }
        const put = (root, o) =>
          Object.entries(o || {}).forEach(([k, v]) => {
            const i = root.querySelector(`[name="${k}"]`);
            if (i) i.value = v;
          });
        put(body.querySelector("#edit-product"), prefill.product || {});
        put(row, prefill.variant || {});
        if (prefill.product && prefill.product.title)
          title().dispatchEvent(new Event("input"));
      }
}