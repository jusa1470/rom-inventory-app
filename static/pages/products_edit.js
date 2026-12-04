import { API } from '../api.js';
import { Dialog } from '../components/dialog.js';
import { Modal } from '../components/modal.js';
import { Toast } from '../components/toast.js';
import { Fmt, esc, sellPrice, splitVariantTitle, variantTitle } from '../util.js';
import { listText, makeHandle, toLb } from './products_utils.js';

/** @typedef {import("./products_types.js").ProductPageMethods} ProductPageMethods */

export class EditProduct {

    /** @this {ProductPageMethods} */
    async _openEdit(p, prefill, onSaved) {
    try { this._opts ||= await API.get("/api/products/new-options"); }
    catch (e) { return Toast.error(e.message); }
    const o = this._opts, cats = o.categories;
    const isNew = !p;
    p = p || {
      title: "",
      vendor: "",
      product_type: "",
      handle: "",
      category_name: "",
      type: "",
      upc: "",
      release_date: "",
      genres: "",
      tags: "",
      status: "ACTIVE",
      variants: [],
      images: [],
    };
    const lbs = (v) => toLb(v.weight, v.weight_unit) ?? "";
    const inp = (name, label, val) => {
      const s = String(val ?? "");
      return `
        <div class="input-group">
          <label class="input-label">${label}</label>
          <input class="input" name="${name}" value="${esc(s)}" data-orig="${esc(s.trim())}">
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
        .map(
          (s) =>
            `<option ${s === p.status ? "selected" : ""}>${s}</option>`,
        )
        .join("")}
          </select>
        </div>
      </div>
      <div class="section-label" id="vhead"><span class="vlabel">Variants</span>
        <button type="button" class="btn btn-ghost btn-sm" id="addv">Add variant</button></div>
      <div id="variants">${(needNew ? [{}] : p.variants).map(vblock).join("")}</div>`;
    body.addEventListener("click", async (e) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      const d = /** @type {HTMLElement | null} */ (
        target.closest("[data-delv]")
      );
      
      if (!d || !await Dialog.confirm(
        "Delete this variant? This cannot be undone.",
        { danger: true }
      )) return;
      
      try {
        const res = await API.delete(
          `/api/products/${encodeURIComponent(p.product_id)}/variants/${encodeURIComponent(d.dataset.delv)}`,
        );
        if (res.dry_run) return Toast.warning("Test mode: nothing written");
        d.closest("[data-vid]").remove();
        Toast.success("Variant deleted");
        this._load();
      } catch (err) {
        Toast.error(err.message);
      }
    });
    body.addEventListener("click", (e) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      const b = target.closest("[data-af]");
      if (b) autofill(b.closest("[data-vid]"));
    });
    body.querySelector("#addv").addEventListener("click", () => {
      body.querySelector("#variants").insertAdjacentHTML("beforeend", vblock({}));
      if (chs.length) fillCh([...body.querySelectorAll("[data-vid]")].pop());
    });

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

    const save = async (btn) => {
      const { product, variants } = collect();
      if (!Object.keys(product).length && !variants.length)
        return Modal.close();
      const label = btn.textContent;
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span>Saving…';
      try {
        const res = isNew
          ? await API.post('/api/products', { product, variants })
          : await API.put(`/api/products/${encodeURIComponent(p.product_id)}`, { product, variants });
        Modal.close();
        res.dry_run ? Toast.warning('Test mode: nothing written') : Toast.success('Saved to Shopify');
        this._load();
        if (onSaved) onSaved();
      } catch (e) {
        if (/already in use/i.test(e.message) && product.handle && !isNew) {
          try {
            const { product: ex } = await API.get(
              `/api/products/by-handle/${encodeURIComponent(product.handle)}`);
            if (ex && ex.product_id !== p.product_id) {
              return this._handleConflict(p, product, variants, ex);
            }
          } catch (e2) {
            Toast.error(e2.message);
            btn.disabled = false;
            btn.textContent = label;
            return;
          }
        }
        Toast.error(e.message);
        btn.disabled = false;
        btn.textContent = label;
      }
    };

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

    const choose = async (c, row) => {
      apply(() => applyRaw(c, row));
      const u = (c.used_by || []).find((x) => x.product_id !== p.product_id);
      if (!u) return;
      let ex;
      try { ex = await API.get(`/api/products/${encodeURIComponent(u.product_id)}`); }
      catch (e) { return Toast.error(e.message); }
      const { product, variants } = collect();
      this._handleConflict(p, product, variants, ex, {
        msg: `UPC ${c.upc} is already on "${ex.title}". Is this the same product?`,
        onNo: openSelf, onCancel: openSelf });
    };

    const autofill = async (row) => {
      const box = row.querySelector(".af-pick");
      const btn = row.querySelector("[data-af]");
      if (btn.disabled) return;
      box.innerHTML = "";
      let items = [];
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span>Autofilling…';
      try {
        if (!isNew) {
          const vid = row.getAttribute("data-vid");
          try {
            const up = (row.querySelector('[name="upc"]')?.value || "").trim();
            const qs = new URLSearchParams();
            if (vid) qs.set("variant_id", vid);
            if (up) qs.set("upc", up);
            ({ items } = await API.get(`/api/products/${encodeURIComponent(p.product_id)}/webami-suggestions?${qs}`));
          } catch (e) { Toast.error(e.message); }
        }
      } finally {
        btn.disabled = false;
        btn.textContent = "Autofill";
      }
      if (!items.length) return apply(() => localFill(row));
      const ok = items.filter((c) => c.artist_match);
      const strong = ok.filter((c) => c.upc_match);
      const auto = items.length === 1 && ok.length ? ok[0] : strong.length === 1 ? strong[0] : null;
      if (auto) return choose(auto, row);
      box.innerHTML = `<div class="ev-list">${items.map((c, i) => `
        <div class="ev-item" data-pick="${i}" style="cursor:pointer">
          <span>${esc(c.title)} — ${esc(c.artist || "")}</span>
          <span class="mono muted">${esc(c.upc)}</span>
          ${c.upc_match ? '<span class="badge badge-new">UPC match</span>' : ""}
          ${c.artist_match ? "" : '<span class="badge badge-error">Artist differs</span>'}
          ${c.used_by && c.used_by.length ? '<span class="badge badge-used">UPC on other variant</span>' : ""}
        </div>`).join("")}</div>`;
      box.onclick = (e) => {
        const t = e.target.closest("[data-pick]");
        if (!t) return;
        box.innerHTML = "";
        choose(items[+t.dataset.pick], row);
      };
    };

    const pf2 = (n) =>
      /** @type {HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null} */ (
        body.querySelector(`#edit-product [name="${n}"]`)
      );
    
    const hf = pf2("handle");
    const note = document.createElement("div");
    note.className = "muted";
    note.style.display = "none";
    note.textContent = "Handle will change — old product URL will break";
    
    if (hf) {
      hf.parentNode?.appendChild(note);
    
      const updNote = () => {
        note.style.display =
          !isNew && hf.value.trim() !== hf.dataset.orig ? "" : "none";
      };
    
      hf.addEventListener("input", updNote);
    
      ["vendor", "title", "type", "product_type"].forEach((n) => {
        pf2(n)?.addEventListener("input", () => {
          const vendor = pf2("vendor");
          const title = pf2("title");
          const type = pf2("type");
          const productType = pf2("product_type");
    
          hf.value = makeHandle(
            vendor?.value || "",
            title?.value || "",
            type?.value || productType?.value || ""
          );
    
          updNote();
        });
      });
    }
    
    const applyOpts = () => {
      const type = pf2("type");
      const title = pf2("title");
      const tags = pf2("tags");
      const genres = pf2("genres");
    
      const c = cats.find((x) => x.name === type?.value);
      const used =
        /- u$/i.test(title?.value.trim() || "") ||
        (tags?.value.toLowerCase().includes("used") ?? false);
    
      const show = !used && (!type?.value || !!(c && c.media));
      const gm = !type?.value || !!(c && c.media);
    
      const g = /** @type {HTMLElement | null} */ (
        genres?.closest(".input-group")
      );
      if (g) g.style.display = gm ? "" : "none";
    
      body.querySelectorAll("[data-opt]").forEach((x) => {
        /** @type {HTMLElement} */ (x).style.display = show ? "" : "none";
      });
    
      const addv = body.querySelector("#addv");
      if (addv) /** @type {HTMLElement} */ (addv).style.display = show ? "" : "none";
    
      const vl = body.querySelector("#vhead .vlabel");
      if (vl) /** @type {HTMLElement} */ (vl).style.display = show ? "" : "none";
    };
    
    pf2("type")?.addEventListener("change", () => {
      const type = pf2("type");
      const c = cats.find((x) => x.name === type?.value);
    
      if (c) {
        const productType = pf2("product_type");
        const category = /** @type {HTMLSelectElement | null} */ (pf2("category"));
    
        if (productType) {
          productType.value = c.product_type;
          productType.dispatchEvent(new Event("input"));
        }
    
        if (category) {
          const n = c.category.split(" > ").pop();
    
          if (n) {
            if (![...category.options].some((o) => o.value === n)) {
              category.add(new Option(n, n));
            }
            category.value = n;
          }
        }
      }
    
      applyOpts();
    });
    
    pf2("tags")?.addEventListener("input", applyOpts);
    pf2("title")?.addEventListener("input", applyOpts);
    body.querySelector("#addv")?.addEventListener("click", applyOpts);
    
    applyOpts();
    
    const category = /** @type {HTMLSelectElement | null} */ (pf2("category"));
    
    if (category && !category.value) {
      const type = pf2("type");
      const productType = pf2("product_type");
    
      const c = cats.find((x) =>
        (type?.value && x.name === type.value) ||
        (productType?.value && x.product_type === productType.value)
      );
    
      if (c) {
        const n = c.category.split(" > ").pop();
    
        if (n) {
          if (![...category.options].some((o) => o.value === n)) {
            category.add(new Option(n, n));
          }
          category.value = n;
        }
      }
    }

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
        pf2("title").dispatchEvent(new Event("input"));
    }

    const openSelf = () => Modal.open({
      title: isNew ? "New product" : `Edit: ${p.title}`,
      body,
      width: "96vw",
      buttons: [
        { label: "Save", cls: "btn-primary", onClick: save },
        ...(onSaved ? [{ label: "Skip", onClick: onSaved }] : []),
        { label: "Cancel", onClick: Modal.close },
      ],
    });
    openSelf();
  }

  /** @this {ProductPageMethods} */
  async _handleConflict(p, product, variants, ex, o = {}) {
    const back = o.onCancel || (() => this._openEdit(p));
    const cur = { ...p, ...product };
    const parts = splitVariantTitle;
    const nz = (s) => String(s || "").trim().toLowerCase();
    const cmpV = (a, b) => {
      const A = parts(a.title), B = parts(b.title);
      const eq = (x, y) => nz(x) === nz(y);
      const upc = a.upc && b.upc ? (a.upc === b.upc ? "same" : "diff") : "n/a";
      return { e: eq(A.e, B.e), c: eq(A.c, B.c), a: eq(A.a, B.a), upc };
    };
    const score = (m) => (m.upc === "same" ? 10 : 0) + m.e + m.c + m.a;
    const mark = (ok) => `<span style="color:var(--${ok ? "green" : "orange"})">${ok ? "✓" : "≠"}</span>`;
    const cell = (v, ok) => `${esc(v || "—")} ${mark(ok)}`;
    const vt = (o) => esc(o.variants.map((v) => v.title || "—").join(" · ") || "—");
    const same = await new Promise((res) => {
      const body = document.createElement("div");
      body.innerHTML = `<div class="muted">${esc(o.msg || "Handle already in use. Is this the same product?")}</div>
        <div class="table-wrap" style="margin-top:12px"><table class="variants-table">
        <thead><tr><th></th><th>Current</th><th>Existing</th></tr></thead><tbody>
        ${[["Title", "title"], ["Vendor", "vendor"], ["Handle", "handle"], ["Type", "type"],
           ["Category", "category_name"], ["UPC", "upc"]].map(([l, k]) =>
          `<tr><td>${l}</td><td>${esc(cur[k] || "—")}</td><td>${esc(ex[k] || "—")}</td></tr>`).join("")}
        <tr><td>Variants</td><td>${vt(cur)}</td><td>${vt(ex)}</td></tr>
        </tbody></table></div>`;
      Modal.open({ title: "Product already exists", body, width: "900px", buttons: [
        { label: "Yes - same product", cls: "btn-primary", onClick: () => res(true) },
        { label: "No - new product", onClick: () => res(false) },
        { label: "Cancel", onClick: () => { res(null); back(); } },
      ] });
    });
    if (same === null) return;

    if (same === false) {
      if (o.onNo) return o.onNo();
      const h = await Dialog.prompt("New handle for this product:", `${product.handle}-2`);
      if (!h) return this._openEdit(p);
      try {
        await API.put(`/api/products/${encodeURIComponent(p.product_id)}`,
          { product: { ...product, handle: h.trim() }, variants });
        Modal.close();
        Toast.success("Saved as new product");
        this._load();
      } catch (e) { Toast.error(e.message); }
      return;
    }

    const cv = variants.find((v) => !v.id) || variants[0];
    const { handle, ...prod } = product;
    const cvT = cv?.title ?? p.variants[0]?.title;
    const cvU = cv?.upc ?? p.variants[0]?.upc;
    const cvv = { title: cvT, upc: cvU };
    const scores = ex.variants.map((x) => score(cmpV(cvv, x)));
    const best = Math.max(...scores, 0);
    const def = Math.max(0, scores.indexOf(best));
    const ncv = parts(cvT);
    const body = document.createElement("div");
    body.innerHTML = `
      <div class="muted">Current variant</div>
      <div class="ev-list" style="margin:6px 0 12px"><div class="ev-item">
        <span>${esc(cv?.title || p.variants[0]?.title || "—")}</span>
        <span class="mono muted">${esc(cv?.upc || "no UPC")}</span>
        <span class="muted">cost ${esc(cv?.cost ?? "—")} · price ${esc(cv?.price ?? "—")}</span></div></div>
      <div class="muted">Existing variants (select merge target)</div>
      <div class="table-wrap" style="margin-top:6px"><table class="variants-table">
        <thead><tr><th></th><th>Edition</th><th>Color</th><th>Attributes</th><th>UPC</th>
          <th class="num">Cost</th><th class="num">Price</th><th class="num">Qty</th><th>Match</th></tr></thead>
        <tbody>
        <tr style="background:var(--bg-raised)"><td>new</td>
          <td>${esc(ncv.e)}</td><td>${esc(ncv.c || "—")}</td><td>${esc(ncv.a || "—")}</td>
          <td class="mono">${esc(cvU || "—")}</td>
          <td class="num">${esc(cv?.cost ?? "—")}</td><td class="num">${esc(cv?.price ?? "—")}</td><td></td><td></td></tr>
        ${ex.variants.map((x, i) => {
          const m = cmpV(cvv, x), t = parts(x.title);
          const full = m.e && m.c && m.a;
          return `<tr>
          <td><input type="radio" name="tv" value="${i}" ${i === def ? "checked" : ""}></td>
          <td>${cell(t.e, m.e)}</td><td>${cell(t.c, m.c)}</td><td>${cell(t.a, m.a)}</td>
          <td class="mono">${esc(x.upc || "—")} ${m.upc === "n/a" ? "" : mark(m.upc === "same")}</td>
          <td class="num">${Fmt.price(x.cost)}</td><td class="num">${Fmt.price(x.price)}</td>
          <td class="num">${x.inventory_quantity ?? 0}</td>
          <td>${m.upc === "same" ? '<span class="badge badge-new">UPC match</span>'
            : full ? '<span class="badge badge-active">Same title</span>'
            : '<span class="badge badge-used">Different</span>'}</td></tr>`;
        }).join("")}</tbody></table></div>
      <div id="tv-note" class="muted" style="margin-top:8px"></div>`;
    const finish = async (vs) => {
      try {
        await API.put(`/api/products/${encodeURIComponent(ex.product_id)}`,
          { product: prod, variants: vs });
        await API.delete(`/api/products/${encodeURIComponent(p.product_id)}`);
        const fresh = await API.get(`/api/products/${encodeURIComponent(ex.product_id)}`);
        Modal.close();
        this._load();
        this._openEdit(fresh);
      } catch (e) { Toast.error(e.message); }
    };
    /** @param {Record<string, any>} [variant] */
    const strip = ({ id, inventory_item_id, media_id, barcode, image_url,
                     inventory_quantity, ...rest } = {}) => rest;
    Modal.open({ title: "Merge or add variant?", body, width: "900px", buttons: [
      { label: "Merge into selected", cls: "btn-primary", onClick: async () => {
        const selected = /** @type {HTMLInputElement | null} */ (
          body.querySelector("[name=tv]:checked")
        );
        if (!selected) return;
        
        const m = ex.variants[+selected.value];
        const c = cmpV(cvv, m);
        if (c.upc === "diff" && !await Dialog.confirm("UPCs differ. Merge anyway (UPC will be overwritten)?", { danger: true })) return;
        if (!(c.e && c.c && c.a) && !await Dialog.confirm("Variant titles differ. Merge anyway (title will be overwritten)?", { danger: true })) return;
        finish(cv && m ? [{ id: m.variant_id, ...strip(cv) }] : []);
      } },
      { label: "New variant", onClick: () => {
        if (!cv) return Toast.error("No variant data");
        const dup = ex.variants.find((x) => {
          const m = cmpV({ title: cv.title, upc: cv.upc }, x);
          return m.e && m.c && m.a;
        });
        if (dup) return Toast.error("Same Edition | Color | Attributes already exists - merge or change the title");
        finish([{ ...strip(cv),
          inventory_quantity: cv.inventory_quantity ?? p.variants[0]?.inventory_quantity ?? 0,
          image_url: cv.image_url || p.images?.[0]?.url }]);
      } },
      { label: "Cancel", onClick: back },
    ] });
  }
}