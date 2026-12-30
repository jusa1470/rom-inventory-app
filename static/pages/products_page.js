import { API } from '../api.js';
import { createMultiSelect } from '../components/multiselect.js';
import { Toast } from '../components/toast.js';
import { Fmt, bindSearch, buildPager, debounce, drawPagers, esc, mixin, statusBadge, thumb, truncCell } from '../util.js';
import { ProductConflict } from './products_conflict.js';
import { ProductDetail } from './products_detail.js';
import { EditProduct } from './products_edit.js';
import { NewProduct } from './products_new.js';
import { listText } from './products_utils.js';
import { DefaultReview } from './products_defaults.js';

/** @typedef {import("./products_types.js").ProductPageMethods} ProductPageMethods */

// key = filter name (and filter-options key); sort = backend sort key
const COLUMNS = [
  { label: "", width: 58 },
  { label: "Title", width: 320, key: "title", sort: "title", filter: "text" },
  {
    label: "Vendor",
    width: 160,
    key: "vendor",
    sort: "vendor",
    filter: "text",
  },
  {
    label: "Status",
    width: 120,
    key: "status",
    sort: "status",
    filter: "select",
  },
  {
    label: "Category",
    width: 200,
    key: "category",
    sort: "category",
    filter: "select",
  },
  { label: "Type", width: 140, key: "type", sort: "type", filter: "select" },
  {
    label: "Genres",
    width: 180,
    key: "genres",
    sort: "genres",
    filter: "select",
  },
  { label: "Tags", width: 180, key: "tags", sort: "tags", filter: "select" },
  { label: "Variants", width: 90, sort: "variants", num: true },
  { label: "Price", width: 140, sort: "price", num: true },
  { label: "Qty", width: 80, sort: "qty", num: true },
  { label: "Created", width: 120, key: "created", sort: "created", filter: "range" },
  { label: "Updated", width: 120, key: "updated", sort: "updated", filter: "range" },
  { label: "", width: 100, clear: true },
];

const TABLE_MIN_WIDTH = COLUMNS.reduce((n, c) => n + (c.width || 0), 0);
const RANGES = [["", "All time"], ["1", "24 hours"], ["7", "7 days"], ["30", "30 days"], ["90", "90 days"], ["365", "1 year"]];

function priceRange(variants) {
  const prices = variants
    .map((v) => parseFloat(v.price))
    .filter((n) => !Number.isNaN(n));
  if (!prices.length) return "—";
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  return lo === hi ? Fmt.price(lo) : `${Fmt.price(lo)} – ${Fmt.price(hi)}`;
}

const totalQty = (variants) =>
  variants.reduce((n, v) => n + (v.inventory_quantity || 0), 0);


export class ProductsPage {

  constructor() {
    this.page = 1;
    this.q = "";
    this.sort = "title";
    this.dir = "asc";
    this.filters = {};
    this._request = 0;
    this._selects = [];
    this._textInputs = [];
  }

  destroy() {
    this._selects.forEach((s) => s.destroy());
    this._selects = [];
  }

  async render(container) {
    this.c = container;
    const page = /** @type {ProductsPage & ProductPageMethods} */ (
      /** @type {unknown} */ (this)
    );
    container.innerHTML = `
      <div class="page">
        <div class="page-title">Products</div>
        <div class="search-row">
          <input class="input" id="p-search" placeholder="Search all columns — title, vendor, UPC…">
          <label class="check-row" style="margin:0"><input type="checkbox" id="p-default"><span>New media, default variant</span></label>
          <button class="btn btn-primary" id="p-new">New product</button>
          <button class="btn btn-ghost" id="p-review">Review defaults</button>
        </div>
        <div id="pager-top"></div>
        <div class="table-wrap">
          <table style="min-width:${TABLE_MIN_WIDTH}px">
            <colgroup>${COLUMNS.map((c) => `<col${c.width ? ` style="width:${c.width}px"` : ""}>`).join("")}</colgroup>
            <thead id="products-head"></thead>
            <tbody id="products-body"></tbody>
          </table>
        </div>
        <div id="pager-bottom"></div>
      </div>`;

      this._textInputs = [];
      container.querySelector("#p-default").checked = !!this.filters.default_variant;
      let options = {};
    try {
      options = await API.get("/api/products/filter-options");
    } catch (e) {
      Toast.error("Failed to load filter options: " + e.message);
    }
    this._buildHead(options);

    this.c.querySelector("#p-default").addEventListener("change", (e) => {
      this.filters.default_variant = e.target.checked ? "true" : "";
      this.page = 1;
      this._load();
    });
    this.c
      .querySelector("#p-new")
      .addEventListener("click", () => page._openNew());
      bindSearch(this.c.querySelector("#p-search"), this.q, (q) => {
        this.q = q;
        this.page = 1;
        this._load();
      });
    this.c.querySelector("#p-review").addEventListener("click", () => page._openDefaults());
    await this._load();
  }

  _buildHead(options) {
    const labels = document.createElement("tr");
    const filters = document.createElement("tr");
    filters.className = "filter-row";

    COLUMNS.forEach((col) => {
      const th = document.createElement("th");
      th.className = [col.num ? "num" : "", col.sort ? "sortable" : ""]
        .join(" ")
        .trim();
      th.innerHTML = `${col.label}<span class="sort-ind" data-sort="${col.sort || ""}"></span>`;
      if (col.sort) th.addEventListener("click", () => this._setSort(col.sort));
      labels.appendChild(th);

      const fth = document.createElement("th");
      if (col.filter === "text") {
        const input = document.createElement("input");
        input.className = "input filter-input";
        input.placeholder = "Filter…";
        input.value = this.filters[col.key] || "";
        input.addEventListener(
          "input",
          debounce(() => {
            this.filters[col.key] = input.value.trim();
            this.page = 1;
            this._load();
          }),
        );
        this._textInputs.push(input);
        fth.appendChild(input);
      } else if (col.filter === "select") {
        const select = createMultiSelect({
          placeholder: "All",
          options: options[col.key] || [],
          selected: this.filters[col.key] || [],
          onChange: (values) => {
            this.filters[col.key] = values;
            this.page = 1;
            this._load();
          },
        });
        this._selects.push(select);
        fth.appendChild(select.el);
      } else if (col.filter === "range") {
        const sel = document.createElement("select");
        sel.className = "input filter-input";
        sel.innerHTML = RANGES.map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
        sel.value = this.filters[col.key] || "";
        sel.addEventListener("change", () => {
          this.filters[col.key] = sel.value;
          this.page = 1;
          this._load();
        });
        this._textInputs.push(sel);
        fth.appendChild(sel);
      } else if (col.clear) {
        const btn = document.createElement("button");
        btn.className = "btn btn-ghost btn-sm";
        btn.textContent = "Clear all";
        btn.addEventListener("click", () => this._clearFilters());
        fth.appendChild(btn);
      }
      filters.appendChild(fth);
    });

    this.c.querySelector("#products-head").replaceChildren(labels, filters);
    this._updateSortIndicators();
  }

  _clearFilters() {
    this.q = "";
    this.filters = {};
    this.page = 1;
    this.c.querySelector("#p-search").value = "";
    this.c.querySelector("#p-default").checked = false;
    this._textInputs.forEach((i) => {
      i.value = "";
    });
    this._selects.forEach((s) => s.clear());
    this._load();
  }

  _setSort(key) {
    if (this.sort === key) {
      this.dir = this.dir === "asc" ? "desc" : "asc";
    } else {
      this.sort = key;
      this.dir = "asc";
    }
    this.page = 1;
    this._updateSortIndicators();
    this._load();
  }

  _updateSortIndicators() {
    this.c.querySelectorAll(".sort-ind").forEach((span) => {
      span.textContent =
        span.dataset.sort === this.sort ? (this.dir === "asc" ? "▲" : "▼") : "";
    });
  }

  _params() {
    const params = new URLSearchParams({
      page: String(this.page),
      sort: this.sort,
      dir: this.dir,
    });
    if (this.q) params.set("q", this.q);
    for (const [key, value] of Object.entries(this.filters)) {
      if (Array.isArray(value)) value.forEach((v) => params.append(key, v));
      else if (value) params.set(key, value);
    }
    return params;
  }

  async _load() {
    const body = this.c.querySelector("#products-body");
    const request = ++this._request;
    try {
      const data = await API.get(`/api/products?${this._params()}`);
      if (request !== this._request || !body.isConnected) return;
      this._renderRows(body, data.items);
      drawPagers(this.c, "", data, (p) => {
        this.page = p;
        this._load();
      });
    } catch (e) {
      if (request !== this._request || !body.isConnected) return;
      body.innerHTML = `<tr><td colspan="${COLUMNS.length}" class="empty-cell">${esc(e.message)}</td></tr>`;
    }
  }

  _renderRows(body, items) {
    const page = /** @type {ProductsPage & ProductPageMethods} */ (
      /** @type {unknown} */ (this)
    );
    if (!items.length) {
      body.innerHTML = `<tr><td colspan="${COLUMNS.length}" class="empty-cell">No products found</td></tr>`;
      return;
    }
    body.innerHTML = items
      .map(
        (p) => `
      <tr>
        <td>${thumb(p.image_url, p.title)}</td>
        <td>${truncCell(p.title)}</td>
        <td>${truncCell(p.vendor)}</td>
        <td>${statusBadge(p.status)}</td>
        <td>${truncCell(p.category_name)}</td>
        <td>${truncCell(p.type)}</td>
        <td>${truncCell(listText(p.genres))}</td>
        <td>${truncCell(listText(p.tags))}</td>
        <td class="num">${p.variants.length}</td>
        <td class="num">${priceRange(p.variants)}</td>
        <td class="num">${totalQty(p.variants)}</td>
        <td>${Fmt.date(p.created_at)}</td>
        <td>${Fmt.date(p.updated_at)}</td>
        <td><button class="btn btn-ghost btn-sm" data-id="${esc(p.product_id)}">View</button></td>
      </tr>`,
      )
      .join("");
    body
      .querySelectorAll("button[data-id]")
      .forEach((btn) =>
        btn.closest("tr").addEventListener("click", () => page._openDetail(btn.dataset.id)),
      );
  }

  reviewDuplicate(p, ex, o) {
    return /** @type {any} */ (this)._handleConflict(p, {}, p.variants, ex, o);
  }
}

mixin(ProductsPage, NewProduct, EditProduct, ProductDetail, ProductConflict, DefaultReview);