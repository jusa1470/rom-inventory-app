import { API } from "../api.js";
import { Dialog } from "../components/dialog.js";
import { pushEach, pushToast } from "../components/push.js";
import { Toast } from "../components/toast.js";
import { bindSearch, buildPager, debounce, dimPagers, drawPagers, esc, truncCell } from "../util.js";

const FIELDS = {
  products: [["title", "Title"], ["vendor", "Vendor"], ["product_type", "Product type"],
    ["type", "MF type"], ["genres", "MF genres"], ["category", "Category"],
    ["mismatch", "Mismatched"], ["price", "Price"], ["image", "Image"], ["upc", "UPC"],
    ["tags", "Tags"], ["cost", "Cost"], ["weight", "Weight (lbs)"]],
  variants: [["title", "Title"], ["image", "Image"], ["price", "Price"], ["cost", "Cost"],
  ["weight", "Weight"], ["release_date", "Release date"], ["upc", "UPC"],
  ["description", "Description"], ["variant_tags", "Variant tags"], ["tracklist", "Tracklist"]],
};
const lab = (kind, f) => (FIELDS[kind].find(x => x[0] === f) || [, f])[1];
const BASE = ["title", "vendor", "product_type", "type", "category", "mismatch"];
const ALLOWED = {
  "media|new": [...BASE, "tags", "genres"],
  "media|used": [...BASE, "tags", "price", "image", "cost"],
  "other|new": [...BASE, "price", "cost", "image", "weight", "upc"],
  "other|used": [...BASE, "price", "cost", "image", "weight", "upc"],
};
const allowed = groups => {
  const pick = pair => pair.some(g => groups.has(g)) ? pair.filter(g => groups.has(g)) : pair;
  return new Set(pick(["media", "other"]).flatMap(m =>
    pick(["new", "used"]).flatMap(u => ALLOWED[`${m}|${u}`])));
};
const k = (kind, id) => `${kind}|${id}`;
const ref = key => { const [kind, id] = key.split("|"); return { kind, id }; };
const BADGE = "width:110px;flex-shrink:0;height:auto;min-height:22px;white-space:normal;justify-content:center;text-align:center;line-height:1.2;padding:3px 8px";
let OPT = { categories: [], type: [], product_type: [], genres: [] };
const optsFor = (kind, f) => kind !== "products" ? null : ({
  type: OPT.type, product_type: OPT.product_type, genres: OPT.genres,
  category: OPT.categories.map(c => c.category) })[f] || null;
const lbl = (f, x) => f === "category" ? String(x).split(" > ").pop() : x;
const gadd = e => {
  const s = e.target;
  if (!s.matches("[data-gadd]") || !s.value) return;
  const i = s.previousElementSibling;
  const cur = i.value.split(",").map(x => x.trim()).filter(Boolean);
  if (!cur.includes(s.value)) cur.push(s.value);
  i.value = cur.join(", ");
  s.value = "";
  i.dispatchEvent(new Event("input", { bubbles: true }));
  i.dispatchEvent(new Event("change", { bubbles: true }));
};
const field = (kind, f, val, attrs, ph = "enter value") => {
  if (f === "tracklist")
    return `<textarea class="input tracks" ${attrs} style="min-width:0;flex:1" placeholder="${ph}">${esc(val ?? "")}</textarea>`;
  const a = optsFor(kind, f);
  if (a && f === "genres") {
    const o = ["", ...a].map(x => `<option value="${esc(x)}">${x ? esc(x) : "+ Add genre"}</option>`).join("");
    return `<input class="input" ${attrs} style="height:28px;min-width:0;flex:1" value="${esc(val ?? "")}" placeholder="comma separated" title="${esc(val ?? "")}">`
      + `<select class="input" data-gadd style="height:28px;width:110px;flex:none">${o}</select>`;
  }
  let v = val ?? "";
  if (a) {
    v = a.find(x => lbl(f, x) === lbl(f, v)) || v;
    const list = [...new Set([v, ...a])].filter(Boolean)
      .sort((x, y) => lbl(f, x).localeCompare(lbl(f, y), undefined, { sensitivity: "base" }));
    return `<select class="input" ${attrs} style="height:28px;min-width:0;flex:1">${["", ...list]
      .map(x => `<option value="${esc(x)}" ${x === v ? "selected" : ""}>${esc(lbl(f, x))}</option>`).join("")}</select>`;
  }
  return `<input class="input" ${attrs} style="height:28px;min-width:0;flex:1" value="${esc(v)}" placeholder="${ph}" title="${esc(v)}">`;
};

export class MissingPage {
  constructor() {
    this.kind = "products"; this.page = 1; this.q = "";
    this.fields = new Set(); this.sel = new Set(); this.edits = {}; this.byKey = {};
    this._request = 0;
    this.groups = new Set();
    this.suggested = false; this.allSel = false; this.excl = new Set(); this.total = 0;
  }
  _isSel(key) { return this.allSel ? !this.excl.has(key) : this.sel.has(key); }
  _setSel(key, on) {
    if (this.allSel) on ? this.excl.delete(key) : this.excl.add(key);
    else on ? this.sel.add(key) : this.sel.delete(key);
  }
  _resetSel() { this.allSel = false; this.excl.clear(); this.sel.clear(); }
  async _stageAll() {
    try {
      const { staged } = await API.post("/api/missing/stage-all", {
        kind: this.kind, q: this.q, fields: [...this.fields],
        groups: this.kind === "products" ? [...this.groups] : [],
        exclude: [...this.excl] });
      Toast.success(`Staged ${staged} fields`);
      this.edits = {}; this._count(); this._load();
    } catch (e) { Toast.error(e.message); }
  }
  destroy() {}

  async render(c) {
    try { OPT = await API.get("/api/products/new-options"); } catch (_) {}
    this.c = c;
    c.innerHTML = `
      <div class="page">
      <div class="page-title">Missing Data</div>
      <div class="muted" style="margin:-12px 0 16px">1. Fill in values · 2. Stage them · 3. Review &amp; push to Shopify &nbsp;(red = required, yellow = optional, green = staged)</div>
      <div class="search-row" style="align-items:center">
        <button class="btn btn-sm" data-k="products">Products</button>
        <button class="btn btn-sm" data-k="variants">Variants</button>
        <input class="input" id="x-search" placeholder="Search title or vendor…" style="margin-left:12px;max-width:340px" value="${esc(this.q)}">
        <div style="flex:1"></div>
        <label class="check-row" style="margin:0 12px 0 0"><input type="checkbox" id="x-sug" ${this.suggested ? "checked" : ""}><span>Has suggestions</span></label>
        <button class="btn btn-ghost btn-sm" data-a="selall">Select all pages</button>
        <button class="btn btn-ghost btn-sm" data-a="stall">Stage all shown</button>
        <button class="btn btn-primary btn-sm" data-a="queue">Review &amp; push (<span id="x-count">0</span>)</button>
      </div>
      <div class="search-row" id="x-groups" style="flex-wrap:wrap;align-items:center">
        <span class="muted">Type:</span>
        ${[["media", "Media"], ["new", "New"], ["used", "Used"], ["other", "Other"]].map(([v, l]) =>
          `<label class="check-row" style="margin:0 12px 0 0"><input type="checkbox" data-g="${v}" ${this.groups.has(v) ? "checked" : ""}><span>${l}</span></label>`).join("")}
      </div>
      <div class="muted" style="margin-bottom:6px">Show items missing:</div>
      <div class="search-row" id="x-fields" style="flex-wrap:wrap"></div>
      <div class="rv-bar" id="x-sel" style="position:static;margin:0 0 12px;display:none">
        <span class="muted" id="x-seln"></span>
        <div style="flex:1"></div>
        <button class="btn btn-primary btn-sm" data-a="stsel">Stage selected</button>
        <button class="btn btn-ghost btn-sm" data-a="desel">Clear selection</button>
      </div>
      <div id="x-pager-top"></div>
        <div class="table-wrap"><table class="variants-table fit">
          <colgroup><col style="width:3%"><col style="width:27%"><col style="width:15%"><col style="width:43%"><col style="width:12%"></colgroup>
          <thead><tr><th><input type="checkbox" id="x-all" title="Select all shown"></th><th>Title</th><th>Vendor</th><th>Missing (fill in, then Stage)</th><th></th></tr></thead>
          <tbody id="x-body"></tbody></table></div>
        <div id="x-pager-bottom"></div>
      </div>`;
    c.querySelectorAll("[data-k]").forEach(b => b.addEventListener("click", () => {
      this.kind = b.dataset.k; this.fields.clear(); this._resetSel(); this.page = 1;
      this._tabs(); this._load();
    }));
    bindSearch(c.querySelector("#x-search"), this.q, q => {
      this.q = q; this._resetSel(); this.page = 1; this._load();
    });
    c.querySelector("#x-sug").addEventListener("change", e => {
      this.suggested = e.target.checked; this._resetSel(); this.page = 1; this._load();
    });
    c.querySelector("#x-all").addEventListener("change", e => {
      Object.values(this.byKey).filter(r => r.kind === this.kind && r.shown)
      .forEach(r => this._setSel(k(r.kind, r.id), e.target.checked));
      this._load();
    });
    const body = c.querySelector("#x-body");
    body.addEventListener("keydown", e => {
      const key = e.target.dataset.e;
      if (e.key === "Enter" && key && e.target.tagName !== "TEXTAREA") this._stage([this.byKey[key]]);
    });
    body.addEventListener("change", gadd);
    body.addEventListener("input", e => {
      const d = e.target.dataset;
      if (d.e) (this.edits[d.e] ||= {})[d.f] = e.target.value;
    });
    body.addEventListener("change", e => {
      const d = e.target.dataset;
      if (d.s) { this._setSel(d.s, e.target.checked); this._selbar(); }
      if (d.e) (this.edits[d.e] ||= {})[d.f] = e.target.value;
    });
    body.addEventListener("click", e => {
      const b = e.target.closest("button");
      if (!b) return;
      const r = this.byKey[b.dataset.key];
      if (b.dataset.st) this._stage([r]);
    });
    c.firstElementChild.addEventListener("click", e => {
      const a = e.target.closest("button[data-a]")?.dataset.a;
      if (!a) return;
      const shown = Object.values(this.byKey).filter(r => r.kind === this.kind && r.shown);
      const chosen = [...this.sel].map(x => this.byKey[x]).filter(r => r && r.kind === this.kind);
      if (a === "desel") { this._resetSel(); this._load(); }
      if (a === "selall") { this._resetSel(); this.allSel = true; this._load(); }
      if (a === "stsel") this.allSel ? this._stageAll() : this._stage(chosen);
      if (a === "stall") this._stage(shown);
      if (a === "queue") this._queue();
    });
    c.querySelectorAll("[data-g]").forEach(cb => cb.addEventListener("change", () => {
      cb.checked ? this.groups.add(cb.dataset.g) : this.groups.delete(cb.dataset.g);
      this._resetSel(); this.page = 1; this._tabs(); this._load();
    }));
    this._tabs();
    this._count();
    await this._load();
  }

  _selbar() {
    const bar = this.c.querySelector("#x-sel");
    if (!bar) return;
    const n = this.allSel ? this.total - this.excl.size
      : [...this.sel].filter(x => x.startsWith(this.kind + "|")).length;
    bar.style.display = n > 0 ? "flex" : "none";
    this.c.querySelector("#x-seln").textContent = `${n} selected${this.allSel ? " (all pages)" : ""}`;
  }

  _tabs() {
    this.c.querySelectorAll("[data-k]").forEach(b => {
      b.className = `btn btn-sm ${b.dataset.k === this.kind ? "btn-primary" : "btn-ghost"}`;
    });
    this.c.querySelector("#x-groups").style.display = this.kind === "products" ? "flex" : "none";
    const box = this.c.querySelector("#x-fields");
    const ok = this.kind === "products" ? allowed(this.groups) : null;
    const shown = FIELDS[this.kind].filter(([f]) => !ok || ok.has(f));
    this.fields.forEach(f => { if (!shown.some(([x]) => x === f)) this.fields.delete(f); });
    box.innerHTML = shown.map(([f, l]) =>
      `<label class="check-row" style="margin:0 12px 0 0"><input type="checkbox" data-f="${f}" ${this.fields.has(f) ? "checked" : ""}><span>${l}</span></label>`).join("");
    box.querySelectorAll("[data-f]").forEach(cb => cb.addEventListener("change", () => {
      cb.checked ? this.fields.add(cb.dataset.f) : this.fields.delete(cb.dataset.f);
      this._resetSel(); this.page = 1; this._load();
    }));
  }

  _v(r, f) {
    return this.edits[k(r.kind, r.id)]?.[f] ?? r.staged[f] ?? r.suggest[f] ?? "";
  }

  async _count() {
    try {
      const { items } = await API.get("/api/missing/queue");
      const el = this.c.querySelector("#x-count");
      if (el) el.textContent = items.length;
    } catch (_) {}
  }

  async _stage(list) {
    const items = [];
    list.forEach(r => r.missing.forEach(f => {
      const v = String(this._v(r, f)).trim();
      if (v) items.push({ kind: r.kind, id: r.id, field: f, value: v });
    }));
    if (!items.length) return Toast.info("Nothing to stage");
    try {
      await API.post("/api/missing/stage", { items });
      list.forEach(r => delete this.edits[k(r.kind, r.id)]);
      Toast.success(`Staged ${items.length} fields`);
      this._count(); this._load();
    } catch (e) { Toast.error(e.message); }
  }

  async _load() {
    const body = this.c.querySelector("#x-body");
    const req = ++this._request;
    body.innerHTML = '<tr><td colspan="5" class="empty-cell"><span class="spinner"></span> Loading…</td></tr>';
    dimPagers(this.c, "x-", true);
    try {
      const p = new URLSearchParams({ kind: this.kind, page: String(this.page) });
      if (this.q) p.set("q", this.q);
      this.fields.forEach(f => p.append("fields", f));
      if (this.kind === "products") this.groups.forEach(g => p.append("groups", g));
      if (this.suggested) p.set("suggested", "true");
      const data = await API.get(`/api/missing?${p}`);
      if (req !== this._request || !body.isConnected) return;
      const pages = Math.max(1, Math.ceil(data.total / data.per_page));
      if (this.page > pages) { this.page = pages; return this._load(); }
      this.total = data.total;
      Object.values(this.byKey).forEach(r => { r.shown = false; });
      data.items.forEach(r => { r.kind = this.kind; r.shown = true; this.byKey[k(r.kind, r.id)] = r; });
      body.innerHTML = data.items.length ? data.items.map(r => {
        const key = k(r.kind, r.id);
        return `<tr>
        <td><input type="checkbox" data-s="${esc(key)}" ${this._isSel(key) ? "checked" : ""}></td>
        <td><div class="pair"><span title="${esc(r.title)}">${esc(r.title)}</span><span class="sub" title="${esc(r.variant_title || "")}">${esc(r.variant_title || "")}</span></div>
            ${r.kind === "products" ? `<div class="muted" style="white-space:normal;line-height:1.4"><div>Category: ${esc(r.current.category || "—")}</div><div>Product type: ${esc(r.current.product_type || "—")}</div><div>Type: ${esc(r.current.type || "—")}</div></div>` : ""}
          </td>
          <td>${truncCell(r.vendor)}</td>
          <td style="white-space:normal">${r.missing.map(f => `
            <div class="flex-row" style="margin:2px 0">
            <span class="badge ${r.staged[f] != null ? "badge-new" : r.optional.includes(f) ? "badge-optional" : "badge-error"}" style="${BADGE}">${esc(lab(r.kind, f))}</span>
              ${field(r.kind, f, this._v(r, f), `data-e="${esc(key)}" data-f="${f}"`)}
              ${r.current && r.current[f] ? `<span class="muted" style="flex-shrink:0;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.current[f])}">Current: ${esc(r.current[f])}</span>` : ""}
            </div>`).join("")}</td>
          <td style="white-space:normal;overflow:visible"><div style="display:flex;flex-direction:column;gap:4px"><button class="btn btn-primary btn-sm" data-st="1" data-key="${esc(key)}">Stage</button></div></td>
        </tr>`;
      }).join("") : '<tr><td colspan="5" class="empty-cell">Nothing missing</td></tr>';
      this.c.querySelector("#x-all").checked =
      data.items.length > 0 && data.items.every(r => this._isSel(k(r.kind, r.id)));
      this._selbar();
      drawPagers(this.c, "x-", data, pg => { this.page = pg; this._load(); });
      dimPagers(this.c, "x-", false);
    } catch (e) {
      if (req === this._request && body.isConnected)
        body.innerHTML = `<tr><td colspan="5" class="empty-cell">${esc(e.message)}</td></tr>`;
    }
  }

  async _queue() {
    const sel = new Set();
    let items = [];
    const post = (u, b) => API.post(`/api/missing/${u}`, b).catch(e => Toast.error(e.message));
    let first = true;
    const load = async () => {
      ({ items } = await API.get("/api/missing/queue"));
      if (first) { first = false; items.forEach(i => sel.add(k(i.kind, i.id))); }
      draw();
    };
    const draw = () => {
      const g = new Map();
      items.forEach(i => { const key = k(i.kind, i.id); if (!g.has(key)) g.set(key, []); g.get(key).push(i); });
      const lines = [...g];
      [...sel].forEach(x => { if (!g.has(x)) sel.delete(x); });
      this.c.innerHTML = `<div class="page" id="mq">
      <div class="page-title">Review Missing Data</div>
      <div class="muted" style="margin:-12px 0 16px">Check the values, edit if needed, then push to Shopify.</div>
      <div class="search-row" style="align-items:center">
        <button class="btn btn-ghost btn-sm" data-a="back">‹ Back to list</button>
        <div style="flex:1"></div>
        ${sel.size ? `<button class="btn btn-ghost btn-sm" data-a="rmsel">Remove selected (${sel.size})</button>` : ""}
        <button class="btn btn-ghost btn-sm" data-a="rmall">Remove all</button></div>
        <div class="table-wrap"><table class="variants-table fit">
          <colgroup><col style="width:3%"><col style="width:27%"><col style="width:58%"><col style="width:12%"></colgroup>
          <thead><tr><th><input type="checkbox" data-all="1" ${lines.length && sel.size === lines.length ? "checked" : ""}></th><th>Item</th><th>Values to push (editable)</th><th></th></tr></thead><tbody>
          ${lines.length ? lines.map(([key, fs]) => {
            const f0 = fs[0];
            const left = FIELDS[f0.kind].filter(([n]) => n !== "mismatch" && !fs.some(x => x.field === n));
            return `<tr>
              <td><input type="checkbox" data-s="${esc(key)}" ${sel.has(key) ? "checked" : ""}></td>
              <td><div class="pair"><span title="${esc(f0.title)}">${esc(f0.title)}</span><span class="sub" title="${esc((f0.variant_title || "") + " · " + (f0.vendor || ""))}">${esc(f0.variant_title || "")} · ${esc(f0.vendor || "")}</span></div></td>
              <td style="white-space:normal">${fs.map(x => `
                <div class="flex-row" style="margin:2px 0">
                  <span class="badge badge-active" style="${BADGE}">${esc(lab(x.kind, x.field))}</span>
                  ${field(x.kind, x.field, x.value, `data-v="${esc(key)}" data-f="${x.field}"`)}
                  <button class="btn btn-ghost btn-sm" data-rf="${esc(key)}" data-f="${x.field}">✕</button></div>`).join("")}
                ${left.length ? `<div style="display:flex;gap:6px;margin-top:6px" data-add="${esc(key)}">
                  <select class="input" style="height:28px;max-width:140px">${left.map(([n, l]) => `<option value="${n}">${l}</option>`).join("")}</select>
                  <span class="addv" style="flex:1;display:flex;min-width:0">${field(f0.kind, left[0][0], "", "", "value")}</span>
                  <button class="btn btn-ghost btn-sm" data-a="add">Add</button></div>` : ""}</td>
              <td><button class="btn btn-ghost btn-sm" data-rl="${esc(key)}">Remove</button></td></tr>`;
          }).join("") : '<tr><td colspan="4" class="empty-cell">Queue is empty</td></tr>'}
          </tbody></table></div>
        <div class="rv-bar"><span class="muted">${sel.size} of ${lines.length} items selected</span><div style="flex:1"></div>
          <button class="btn btn-primary" data-a="push" ${sel.size ? "" : "disabled"}>Push ${sel.size} to Shopify</button></div></div>`;
      const root = this.c.querySelector("#mq");
      root.addEventListener("change", gadd);
      root.addEventListener("change", async e => {
        if (e.target.matches("[data-add] > select")) {
          const w = e.target.parentElement;
          w.querySelector(".addv").innerHTML = field(ref(w.dataset.add).kind, e.target.value, "", "", "value");
          return;
        }
        const d = e.target.dataset;
        if (d.all) { e.target.checked ? lines.forEach(([x]) => sel.add(x)) : sel.clear(); return draw(); }
        if (d.s) { e.target.checked ? sel.add(d.s) : sel.delete(d.s); return draw(); }
        if (d.v) {
          const value = e.target.value.trim();
          if (!value) { Toast.error("Value required"); return load(); }
          await post("stage", { items: [{ ...ref(d.v), field: d.f, value }] });
        }
      });
      root.addEventListener("click", async e => {
        const b = e.target.closest("button");
        if (!b) return;
        const d = b.dataset;
        if (d.a === "back") return this.render(this.c);
        if (d.a === "rmsel" || d.a === "rmall") {
          const ks = d.a === "rmall" ? lines.map(l => l[0]) : [...sel];
          if (!ks.length || !await Dialog.confirm(`Remove ${ks.length} lines?`, { danger: true })) return;
          await post("queue/remove", { items: ks.map(ref) });
          return load();
        }
        if (d.rl) { await post("queue/remove", { items: [ref(d.rl)] }); return load(); }
        if (d.rf) { await post("queue/remove", { items: [{ ...ref(d.rf), field: d.f }] }); return load(); }
        if (d.a === "add") {
          const w = b.closest("[data-add]");
          const value = w.querySelector(".addv").firstElementChild.value.trim();
          if (!value) return Toast.error("Enter a value");
          await post("stage", { items: [{ ...ref(w.dataset.add), field: w.querySelector("select").value, value }] });
          return load();
        }
        if (d.a === "push") {
          if (!sel.size) return Toast.info("Nothing selected");
          const keys = [...sel];
          const chunks = Array.from({ length: Math.ceil(keys.length / 25) },
            (_, i) => keys.slice(i * 25, i * 25 + 25));
          const { results, errors, dry } = await pushEach(b, chunks,
            (g, resolutions) => API.post("/api/missing/queue/push?sync=false", { keys: g, resolutions }));
          const pushed = results.reduce((n, r) => n + r.pushed, 0);
          pushToast({ errors, dry }, `Pushed ${pushed}`);
          if (!root.isConnected) return;
          if (dry) return load();
          sel.clear();
          this._resetSel();
          this.byKey = {};
          return errors.length ? load() : this.render(this.c);
        }
      });
    };
    try { await load(); } catch (e) { Toast.error(e.message); }
  }
}