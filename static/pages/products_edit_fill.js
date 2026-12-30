import { Toast } from '../components/toast.js';
import { sellPrice } from '../util.js';
import { makeHandle, setCategory, toLb, updateHandle } from './products_utils.js';

const field = (root, name) =>
  /** @type {HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null} */ (
    root.querySelector(`[name="${name}"]`)
  );

export function apply(ctx, fn) {
  const { body, applyOpts } = ctx;
  const els = /** @type {HTMLInputElement[]} */ ([...body.querySelectorAll("[name]")]);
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
}

export function applyRaw(ctx, c, row) {
  const { body, p, cats } = ctx;
  const s = c.suggested;

  const set = (n, val) => {
    const i = field(row, n);
    if (i && val != null && val !== "" && val !== "None") i.value = val;
  };

  set("edition", s.edition);
  set("color", s.color);
  set("attributes", s.attributes);
  const merge = (a, b) => [...new Set(`${a},${b || ""}`.split(",").map(x => x.trim()).filter(Boolean))].join(", ");
  const vt = field(row, "variant_tags");
  if (vt) vt.value = merge(vt.value, s.variant_tags);
  set("upc", c.upc || p.upc);
  set("description", c.description);
  set("release_date", c.release_date);
  set("tracklist", c.tracklist);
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
  if (c.genres && genres) genres.value = c.genres.split(",").join(", ");

  const df = c.defaults || {};

  const type = pf("type");
  if (df.type && type && !type.value.trim()) type.value = df.type;

  const productType = pf("product_type");
  if (df.product_type && productType) productType.value = df.product_type;

  const category = /** @type {HTMLSelectElement | null} */ (pf("category"));
  if (df.category) setCategory(category, df.category);
  if (category && !category.value) {
    const k = cats.find((x) =>
      x.name === type?.value || x.product_type === productType?.value);
    if (k) setCategory(category, k.category);
  }

  const tags = pf("tags");
  if (df.tags && tags) tags.value = merge(tags.value, df.tags);

  updateHandle(pf);

  const cost = field(row, "cost");
  const price = field(row, "price");
  if (c.price != null && cost && !cost.value.trim()) set("cost", c.price.toFixed(2));
  const base = parseFloat(cost?.value);
  if (price && !(parseFloat(price.value) > 0) && base > 0) set("price", sellPrice(base));
}

export function localFill(ctx, row, genres = "", parts = null) {
  const { body, p, cats } = ctx;
  const pr = body.querySelector("#edit-product");
  if (!pr) return;

  const pf = (n) => field(pr, n);

  const set = (r, n, val) => {
    const i = field(r, n);
    if (i && !i.value.trim() && val) i.value = String(val);
  };

  const type = pf("type");
  const productType = pf("product_type");
  const title = pf("title");
  const category = /** @type {HTMLSelectElement | null} */ (pf("category"));

  const g = pf("genres");
  if (genres && g) g.value = genres.split(",").join(", ");

  const c = cats.find((x) =>
    x.name === type?.value || x.product_type === productType?.value);

  if (c) {
    set(pr, "type", c.name);
    const used = /- u$/i.test(title?.value.trim() || "") ||
      (pf("tags")?.value.toLowerCase().includes("used") ?? false);
    set(pr, "product_type", used && c.media ? "Used" : c.product_type);
    if (c.media) set(pr, "tags", `${used ? "Used" : "New"}, ${c.name}`);

    if (category && !category.value) setCategory(category, c.category);
  }

  const put = (n, v) => {
    const i = field(row, n);
    if (i && v && v !== "None") i.value = v;
  };
  if (parts) {
    if (title && parts.title) title.value = parts.title;
    put("edition", parts.edition);
    put("color", parts.color);
    put("attributes", parts.attributes);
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

  const cost = parseFloat(field(row, "cost")?.value || "");
  if (cost > 0) set(row, "price", sellPrice(cost));

  updateHandle(pf);
}

export function applyPrefill(ctx, prefill) {
  const { body, isNew, needNew, vblock } = ctx;
  const title = () => body.querySelector('#edit-product [name="title"]');
  if (!prefill) return;

  let row = prefill.variantId
    ? /** @type {HTMLElement[]} */ ([...body.querySelectorAll("[data-vid]")])
        .find((r) => r.dataset.vid === prefill.variantId) ?? null
    : null;

  if (!row) {
    if (!isNew && !needNew) {
      body.querySelector("#variants")?.insertAdjacentHTML("beforeend", vblock({}));
    }
    row = /** @type {HTMLElement[]} */ ([...body.querySelectorAll("[data-vid]")]).pop() ?? null;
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